/**
 * legal-identity-settings.js — Settings > Company Profile > "Legal name & d/b/a" (J-053, Joe 2026-12-21:
 * "a better system in the CRM that allows set up of dbas in the system for auto contract formatting").
 *
 * What the company sets, on companyProfile.brand (clause-set.js identityFor reads it; partyFor and
 * signerLineFor turn it into the party line, the "Parties" clause and the company signer line):
 *   entityName      the legal name that signs ("No Big Deal Solutions LLC")
 *   entityType      llc | corporation | partnership | sole_proprietor
 *   formationState  the two-letter state it was formed in
 *   signerName, signerTitle   who signs, and as what ("Jonathan Deal", "Managing Member")
 *   dbas            up to 5 { name, states }: each d/b/a and the states it may print in (or ALL)
 *   dbaPrint        the switch. OFF for every company until it ticks it.
 *   dbaOn           the papers a d/b/a prints on: contract, cancelNotice, forms
 *
 * A d/b/a prints only with the switch on, on a paper ticked here, for a job in a state that d/b/a
 * lists. Everything else prints the legal name alone. Saved with window._saveCompanyProfile (a
 * merge), owner or company_admin only. The panel is built here under the Letterhead panel (found by
 * #cp_businessLicense), so dashboard.html carries no new markup. Loaded lazily from
 * tenant-account-ui.js. No inline handlers, no style attributes, every value escaped.
 *
 * The pure half (parseStates / collect / previews) is require()-able for
 * tests/legal-identity-dba-2026-12-21.test.js.
 */
(function (root) {
  'use strict';

  var node = typeof module === 'object' && module.exports;
  function clauseSet() { return node ? require('./clause-set') : (root && root.NBDClauseSet) || null; }

  var TYPES = [['', 'Not set'], ['llc', 'LLC (limited liability company)'], ['corporation', 'Corporation'],
    ['partnership', 'Partnership'], ['sole_proprietor', 'Sole proprietor']];
  var PAPERS = [['contract', 'Contracts and e-signed estimates'], ['cancelNotice', 'Cancellation notices'], ['forms', 'Job forms (walkthrough, decking, condition)']];
  var ROWS = 5;

  /** "ky, Oh ,all" -> { states: ['KY','OH','ALL'], bad: [] }; anything that is not a state code goes in bad. */
  function parseStates(text, names) {
    var N = names || {};
    var out = [], bad = [];
    String(text == null ? '' : text).split(/[\s,;]+/).forEach(function (raw) {
      var c = raw.trim().toUpperCase();
      if (!c) return;
      if (c !== 'ALL' && !N[c]) { bad.push(raw.trim()); return; }
      if (out.indexOf(c) === -1) out.push(c);
    });
    return { states: out, bad: bad };
  }

  /**
   * The form's values -> { brand, errors }. vals: { entityName, entityType, formationState, signerName, signerTitle,
   * dbaPrint, dbaOn: [], dbas: [{ name, states (text) }] }. A d/b/a row with states but no name, or a state that is
   * not one, is an error: nothing is saved.
   */
  function collect(vals, names) {
    var v = vals || {};
    var errors = [];
    var s = function (x, max) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, max || 120); };
    var dbas = [];
    (v.dbas || []).forEach(function (row, i) {
      var name = s(row && row.name);
      var p = parseStates(row && row.states, names);
      if (p.bad.length) errors.push('d/b/a ' + (i + 1) + ': "' + p.bad.join(', ') + '" is not a two-letter state (or ALL).');
      if (!name && p.states.length) errors.push('d/b/a ' + (i + 1) + ': add the name, or clear its states.');
      if (name && dbas.length < ROWS) dbas.push({ name: name, states: p.states });
    });
    var type = s(v.entityType, 20);
    var st = s(v.formationState, 2).toUpperCase();
    var brand = {
      entityName: s(v.entityName),
      entityType: TYPES.some(function (t) { return t[0] === type; }) ? type : '',
      formationState: (names || {})[st] ? st : '',
      signerName: s(v.signerName),
      signerTitle: s(v.signerTitle, 60),
      dbas: dbas,
      dbaPrint: v.dbaPrint === true,
      dbaOn: PAPERS.map(function (p) { return p[0]; }).filter(function (k) { return (v.dbaOn || []).indexOf(k) !== -1; })
    };
    if (brand.dbaPrint && !dbas.some(function (d) { return d.states.length; })) {
      errors.push('To print a d/b/a, list at least one state for it (or ALL).');
    }
    if (brand.dbaPrint && !brand.dbaOn.length) errors.push('To print a d/b/a, tick at least one kind of paper.');
    return { brand: brand, errors: errors };
  }

  /**
   * What a contract's "Parties" clause would say, per state: the formation state, every state a d/b/a lists, then
   * "Any other state". [{ label, text }].
   */
  function previews(brand, isNbd) {
    var CS = clauseSet();
    if (!CS || typeof CS.partyFor !== 'function') return [];
    var id = CS.identityFor(brand || {}, isNbd);
    var states = [];
    if (id.formationState) states.push(id.formationState);
    id.dbas.forEach(function (d) { d.states.forEach(function (c) { if (c !== 'ALL' && states.indexOf(c) === -1) states.push(c); }); });
    var out = states.map(function (c) {
      return { label: CS.STATE_NAMES[c] || c, text: CS.partyFor(brand || {}, isNbd, { state: c, kind: 'contract' }).description };
    });
    out.push({ label: states.length ? 'Any other state' : 'Every state', text: CS.partyFor(brand || {}, isNbd, { state: '', kind: 'contract' }).description });
    return out;
  }

  var api = { TYPES: TYPES, PAPERS: PAPERS, ROWS: ROWS, parseStates: parseStates, collect: collect, previews: previews };
  if (node) module.exports = api;

  var W = root;
  var doc = W && W.document;
  if (!W || !doc || W.NBDLegalIdentitySettings) return;
  W.NBDLegalIdentitySettings = api;

  function esc(x) {
    return String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m, k) { if (typeof W.showToast === 'function') W.showToast(m, k); }
  /** The owner (solo, or the company keyed by their uid) or a company_admin: the companyProfile writers. */
  function canEdit() {
    var c = W._userClaims || {}, uid = (W._user && W._user.uid) || '';
    var r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }
  function gate() {
    var b = null;
    try { b = typeof W._brand === 'function' ? W._brand() : null; } catch (e) { b = null; }
    var looksNbd = !b || !b.legalName || b.legalName === 'No Big Deal Home Solutions';
    var platform = typeof W._isNbdPlatformTenant === 'function' ? !!W._isNbdPlatformTenant() : looksNbd;
    // Another company still wearing NBD's brand (no Legal / Company Name yet) must not save NBD's identity as its own.
    return { brand: b || {}, isNbd: looksNbd && platform, needsName: looksNbd && !platform };
  }
  var csAsked = false;
  function ensureClauseSet() {
    if (clauseSet() || csAsked || !W.ScriptLoader || typeof W.ScriptLoader.load !== 'function') return;
    csAsked = true;
    try {
      Promise.resolve(W.ScriptLoader.load('js/clause-set-text.js?v=5'))
        .then(function () { return W.ScriptLoader.load('js/clause-set.js?v=16'); })
        .then(function () { render(); }, function () { csAsked = false; });
    } catch (e) { csAsked = false; }
  }

  var panel = null, cssAsked = false;
  function stateOptions(cur, CS) {
    var names = (CS && CS.STATE_NAMES) || {};
    return '<option value="">Not set</option>' + Object.keys(names).sort(function (a, b) { return names[a] < names[b] ? -1 : 1; })
      .map(function (c) { return '<option value="' + c + '"' + (c === cur ? ' selected' : '') + '>' + esc(names[c]) + '</option>'; }).join('');
  }
  function render() {
    var anchor = doc.getElementById('cp_businessLicense');
    var host = anchor && anchor.closest ? anchor.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    var CS = clauseSet();
    if (!CS) { ensureClauseSet(); return; }
    if (!cssAsked && W.ScriptLoader && typeof W.ScriptLoader.load === 'function') {
      cssAsked = true;
      try { W.ScriptLoader.load('css/legal-identity-settings.css?v=1'); } catch (e) { /* unstyled still works */ }
    }
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      panel.setAttribute('data-lid', 'panel');
      host.parentNode.insertBefore(panel, host.nextElementSibling || null);
      panel.addEventListener('click', onClick);
    }
    var g = gate();
    var id = CS.identityFor(g.brand, g.isNbd);
    var edit = canEdit() && !g.needsName;
    var dis = edit ? '' : ' disabled';
    var input = function (key, label, val, max) {
      return '<div class="sf"><label for="cp_lid_' + key + '">' + esc(label) + '</label>' +
        '<input type="text" id="cp_lid_' + key + '" maxlength="' + (max || 120) + '" autocomplete="off" value="' + esc(val) + '"' + dis + '></div>';
    };
    var rows = '';
    for (var i = 0; i < ROWS; i++) {
      var d = id.dbas[i] || { name: '', states: [] };
      rows += '<div class="sf-row lid-dba-row">' +
        '<div class="sf"><label for="cp_lid_dba' + i + '">d/b/a name ' + (i + 1) + '</label>' +
          '<input type="text" id="cp_lid_dba' + i + '" maxlength="120" autocomplete="off" value="' + esc(d.name) + '"' + dis + '></div>' +
        '<div class="sf lid-states"><label for="cp_lid_dbaSt' + i + '">States it is registered in</label>' +
          '<input type="text" id="cp_lid_dbaSt' + i + '" maxlength="80" autocomplete="off" placeholder="KY, OH or ALL" value="' + esc(d.states.join(', ')) + '"' + dis + '></div>' +
      '</div>';
    }
    var papers = PAPERS.map(function (p) {
      return '<label class="lid-check"><input type="checkbox" data-lid-paper="' + p[0] + '"' + (id.dbaOn.indexOf(p[0]) !== -1 ? ' checked' : '') + dis + '> ' + esc(p[1]) + '</label>';
    }).join('');
    var pv = previews(g.brand, g.isNbd).map(function (x) {
      return '<li><strong>' + esc(x.label) + ':</strong> ' + esc(x.text || '(set the legal name first)') + '</li>';
    }).join('');
    panel.innerHTML =
      '<div class="panel-hdr"><div><div class="panel-label">The company that signs your contracts, and any d/b/a names. Contracts, cancellation notices and job forms name the company from here.</div>' +
        '<div class="panel-title">Legal name &amp; d/b/a</div></div></div>' +
      '<div class="panel-body">' +
        (g.needsName ? '<p class="lid-note">Set your Legal / Company Name in Brand Identity and save it first.</p>' : '') +
        '<div class="sf-row">' + input('entityName', 'Legal name (the company that signs)', id.entity) +
          '<div class="sf"><label for="cp_lid_entityType">Business type</label><select id="cp_lid_entityType" class="lid-select"' + dis + '>' +
            TYPES.map(function (t) { return '<option value="' + t[0] + '"' + (t[0] === id.entityType ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') +
          '</select></div>' +
          '<div class="sf"><label for="cp_lid_formationState">State it was formed in</label><select id="cp_lid_formationState" class="lid-select"' + dis + '>' + stateOptions(id.formationState, CS) + '</select></div>' +
        '</div>' +
        '<div class="sf-row">' + input('signerName', 'Who signs for the company', id.signer) + input('signerTitle', 'Their title', id.signerTitle, 60) + '</div>' +
        '<div class="lid-sub">d/b/a names</div>' + rows +
        '<label class="lid-check lid-switch"><input type="checkbox" id="cp_lid_dbaPrint"' + (id.dbaPrint ? ' checked' : '') + dis + '> Print my d/b/a on paperwork</label>' +
        '<p class="lid-note">Off until you tick it. A d/b/a prints only in the states listed for it. Turn this on once your attorney confirms each d/b/a is registered in those states.</p>' +
        '<div class="lid-sub">Papers that show the d/b/a</div><div class="lid-papers">' + papers + '</div>' +
        '<div class="lid-sub">How your contracts name you</div><ul class="lid-preview">' + pv + '</ul>' +
        (edit ? '<div class="lid-row"><button type="button" class="btn btn-ghost lid-save" data-lid="save">Save legal name &amp; d/b/a</button></div>'
          : (g.needsName ? '' : '<p class="lid-note">Only the owner or an admin can change this.</p>')) +
      '</div>';
  }
  function val(id) { var el = doc.getElementById(id); return el ? el.value : ''; }
  function onClick(e) {
    var t = e && e.target && e.target.closest ? e.target.closest('[data-lid="save"]') : null;
    if (!t || !canEdit() || gate().needsName) return;
    var CS = clauseSet();
    if (!CS) { toast('Not saved: reload the page and try again', 'error'); return; }
    var dbas = [];
    for (var i = 0; i < ROWS; i++) dbas.push({ name: val('cp_lid_dba' + i), states: val('cp_lid_dbaSt' + i) });
    var on = [];
    Array.prototype.forEach.call(panel.querySelectorAll('[data-lid-paper]'), function (c) { if (c.checked) on.push(c.getAttribute('data-lid-paper')); });
    var sw = doc.getElementById('cp_lid_dbaPrint');
    var r = collect({ entityName: val('cp_lid_entityName'), entityType: val('cp_lid_entityType'), formationState: val('cp_lid_formationState'),
      signerName: val('cp_lid_signerName'), signerTitle: val('cp_lid_signerTitle'), dbaPrint: !!(sw && sw.checked), dbaOn: on, dbas: dbas }, CS.STATE_NAMES);
    if (r.errors.length) { toast(r.errors[0], 'error'); return; }
    if (typeof W._saveCompanyProfile !== 'function') { toast('Not saved: the company profile is still loading', 'error'); return; }
    Promise.resolve().then(function () { return W._saveCompanyProfile({ brand: r.brand }); }).then(function () {
      toast(r.brand.dbaPrint ? 'Saved. Your d/b/a now prints where you chose.' : 'Saved. No d/b/a prints.', 'success');
      render();
    }, function (err) {
      toast('Not saved: ' + ((err && err.message) || 'error'), 'error');
    });
  }

  function hook() {
    var prev = W.switchSettingsTab;
    if (typeof prev !== 'function') return false;
    if (prev.__lidWrapped) return true;
    var wrapped = function () {
      var out = prev.apply(this, arguments);
      try { render(); } catch (e) { /* never break the tab switch */ }
      return out;
    };
    Object.keys(prev).forEach(function (k) { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__lidWrapped = true;
    W.switchSettingsTab = wrapped;
    return true;
  }
  if (typeof W.addEventListener === 'function') W.addEventListener('nbd:company-profile-loaded', function () { try { render(); } catch (e) {} });
  hook();
  try { render(); } catch (e) { /* the tab hook paints it later */ }
})(typeof window !== 'undefined' ? window : null);
