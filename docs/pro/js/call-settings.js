/**
 * call-settings.js — the company's Call Center choices (J-043, Joe 2026-12-20:
 * "chips and labels editable per company in Settings, your choices as the
 * defaults").
 *
 *   companies/{tenant}/call_settings/main = {
 *     promiseChips  the promise kinds the sheet shows, in order (promise-logic KIND_KEYS)
 *     endOfDay      'HH:MM' a promise is due by unless a time is picked
 *     labelKinds    the label kinds the Label sheet shows first (the rest sit behind More)
 *     labelPolicy   { kind: 'surface' | 'quiet' | 'hide' } a kind's usual choice
 *     companyId, updatedBy, updatedAtMs
 *   }
 * No doc, or a field missing, means the built-in defaults (Joe's choices).
 * firestore.rules: every member reads, the owner or a company_admin writes.
 *
 *   NBDCallSettings.get()   → the normalized settings (defaults until loaded)
 *   NBDCallSettings.load()  → reads once per page (re-read with force)
 *
 * The Settings panel ("Call Center") is built here under Company Profile's
 * Time zone panel, the same way company-timezone-settings.js builds its own,
 * so dashboard.html carries no new markup. It rides the lazy promise and
 * contactlabels bundles (get) and the tenantsettings bundle (the panel).
 * Strict CSP: classes and delegated listeners, every value escaped.
 *
 * Pure half (normalize / toDoc) is require()-able for tests.
 */
(function (root) {
  'use strict';

  var PROMISE_KEYS = ['callback', 'visit', 'estimate', 'invoice', 'docs', 'order', 'waiting', 'other'];
  var PROMISE_LABEL = {
    callback: 'Call back', visit: 'Come out today', estimate: 'Send estimate', invoice: 'Send invoice',
    docs: 'Send photos/docs', order: 'Order materials', waiting: 'Waiting on them', other: 'Other',
  };
  var LABEL_KINDS = ['customer', 'prospect', 'contractor', 'sub', 'supplier', 'insurance', 'referral', 'personal', 'spam', 'recruiter', 'other',
    'realtor', 'property_manager', 'inspector', 'vendor_rep'];
  var LABEL_PRIMARY = ['customer', 'sub', 'supplier', 'insurance', 'personal', 'spam', 'recruiter'];
  var POLICIES = ['surface', 'quiet', 'hide'];
  var DEFAULT_END_OF_DAY = '17:00';
  var HM = /^([01]\d|2[0-3]):[0-5]\d$/;

  function uniqIn(list, allowed, max) {
    var out = [];
    (Array.isArray(list) ? list : []).forEach(function (k) { if (allowed.indexOf(k) !== -1 && out.indexOf(k) === -1 && out.length < max) out.push(k); });
    return out;
  }
  /** Any stored doc (or none) → the settings the sheets use. */
  function normalize(d) {
    var x = d && typeof d === 'object' ? d : {};
    var chips = uniqIn(x.promiseChips, PROMISE_KEYS, 12);
    var kinds = uniqIn(x.labelKinds, LABEL_KINDS, 16);
    var pol = {};
    if (x.labelPolicy && typeof x.labelPolicy === 'object') {
      Object.keys(x.labelPolicy).forEach(function (k) { if (LABEL_KINDS.indexOf(k) !== -1 && POLICIES.indexOf(x.labelPolicy[k]) !== -1) pol[k] = x.labelPolicy[k]; });
    }
    return {
      promiseChips: chips.length ? chips : PROMISE_KEYS.slice(),
      endOfDay: typeof x.endOfDay === 'string' && HM.test(x.endOfDay) ? x.endOfDay : DEFAULT_END_OF_DAY,
      labelKinds: kinds.length ? kinds : LABEL_PRIMARY.slice(),
      labelPolicy: pol,
    };
  }
  /** The doc to write from a form's picks (or { error }). */
  function toDoc(o, companyId, uid, nowMs) {
    var x = o || {};
    var chips = uniqIn(x.promiseChips, PROMISE_KEYS, 12);
    if (!chips.length) return { error: 'Keep at least one promise chip.' };
    var kinds = uniqIn(x.labelKinds, LABEL_KINDS, 16);
    if (!kinds.length) return { error: 'Keep at least one label shown first.' };
    if (typeof x.endOfDay !== 'string' || !HM.test(x.endOfDay)) return { error: 'Pick an end of day time.' };
    if (!companyId || !uid) return { error: 'Not signed in.' };
    var pol = normalize({ labelPolicy: x.labelPolicy }).labelPolicy;
    return { promiseChips: chips, endOfDay: x.endOfDay, labelKinds: kinds, labelPolicy: pol, companyId: String(companyId), updatedBy: String(uid), updatedAtMs: Number(nowMs) || Date.now() };
  }

  var api = { PROMISE_KEYS: PROMISE_KEYS, LABEL_KINDS: LABEL_KINDS, LABEL_PRIMARY: LABEL_PRIMARY, DEFAULT_END_OF_DAY: DEFAULT_END_OF_DAY, normalize: normalize, toDoc: toDoc };
  if (typeof module === 'object' && module.exports) module.exports = api;

  var W = root;
  var doc = W && W.document;
  if (!W || !doc || W.NBDCallSettings) return;

  var state = { s: normalize(null), loaded: false, busy: null };
  function claims() { return W._userClaims || {}; }
  function uid() { return (W._user && W._user.uid) || ''; }
  function tenant() { return claims().companyId || uid() || ''; }
  function ref() { return W.doc(W.db, 'companies', tenant(), 'call_settings', 'main'); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m, k) { if (typeof W.showToast === 'function') W.showToast(m, k); }
  function canEdit() {
    var c = claims(), u = uid();
    var r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return !!u && (!c.companyId || c.companyId === u);
  }

  async function load(force) {
    if (state.loaded && !force) return state.s;
    if (state.busy) return state.busy;
    if (!tenant() || !W.db || !W.getDoc || !W.doc) return state.s;
    state.busy = (async function () {
      try {
        var snap = await W.getDoc(ref());
        state.s = normalize(snap && snap.exists && snap.exists() ? snap.data() : null);
        state.loaded = true;
      } catch (e) { /* defaults stay: every chip, 5 PM */ }
      state.busy = null;
      try { W.dispatchEvent(new CustomEvent('nbd:call-settings')); } catch (_) { /* old browser */ }
      return state.s;
    })();
    return state.busy;
  }

  // ── Settings > Company Profile > Call Center ─────────────────────────
  var panel = null;
  var LG = function () { return W.NBDContactLabelsLogic || null; };
  function kindLabel(k) {
    var L = LG();
    if (L && L.KIND_LABEL && L.KIND_LABEL[k]) return L.KIND_LABEL[k];
    return k.replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); });
  }
  var POLICY_LABEL = { surface: 'Keep on Today', quiet: 'Only if I promised', hide: 'Stop surfacing' };
  var BUILTIN_POLICY = {
    customer: 'surface', prospect: 'surface', contractor: 'quiet', sub: 'quiet', supplier: 'quiet', insurance: 'surface', referral: 'surface',
    personal: 'hide', spam: 'hide', recruiter: 'quiet', other: 'surface', realtor: 'surface', property_manager: 'surface', inspector: 'surface', vendor_rep: 'quiet',
  };
  function render() {
    var anchor = doc.querySelector('[data-cotz="panel"]') || (doc.getElementById('cp_businessLicense') && doc.getElementById('cp_businessLicense').closest('.panel'));
    if (!anchor || !anchor.parentNode) return;
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      panel.setAttribute('data-cset', 'panel');
      anchor.parentNode.insertBefore(panel, anchor.nextElementSibling || null);
      panel.addEventListener('click', onClick);
    }
    var s = state.s, edit = canEdit(), dis = edit ? '' : ' disabled';
    var chips = PROMISE_KEYS.map(function (k) {
      return '<label class="cset-check"><input type="checkbox" data-cset-chip="' + k + '"' + (s.promiseChips.indexOf(k) !== -1 ? ' checked' : '') + dis + '> ' + esc(PROMISE_LABEL[k]) + '</label>';
    }).join('');
    var kinds = LABEL_KINDS.map(function (k) {
      var p = s.labelPolicy[k] || BUILTIN_POLICY[k];
      return '<div class="cset-row"><label class="cset-check"><input type="checkbox" data-cset-kind="' + k + '"' + (s.labelKinds.indexOf(k) !== -1 ? ' checked' : '') + dis + '> ' + esc(kindLabel(k)) + '</label>' +
        '<select data-cset-pol="' + k + '" aria-label="' + esc(kindLabel(k)) + ': usual choice"' + dis + '>' +
        POLICIES.map(function (x) { return '<option value="' + x + '"' + (x === p ? ' selected' : '') + '>' + esc(POLICY_LABEL[x]) + '</option>'; }).join('') + '</select></div>';
    }).join('');
    panel.innerHTML =
      '<div class="panel-hdr"><div><div class="panel-label">What the promise and label sheets offer on Today and in the Call Center.</div>' +
        '<div class="panel-title">Call Center</div></div></div>' +
      '<div class="panel-body">' +
        '<div class="sf"><label>Promise chips (Nothing owed always shows)</label>' + chips + '</div>' +
        '<div class="sf"><label for="cset_eod">End of day: a promise is due by this time unless you pick one</label>' +
          '<input type="time" id="cset_eod" step="900" value="' + esc(s.endOfDay) + '"' + dis + '></div>' +
        '<div class="sf"><label>Labels shown first (the rest sit behind More), and what each one usually does</label>' + kinds + '</div>' +
        (edit ? '<div class="cotz-row"><button type="button" class="btn btn-ghost" data-cset="save">Save Call Center choices</button></div>'
          : '<p class="cotz-note">Only the owner or an admin can change these.</p>') +
      '</div>';
  }
  function picks() {
    var q = function (sel) { return Array.prototype.slice.call(panel.querySelectorAll(sel)); };
    var pol = {};
    q('[data-cset-pol]').forEach(function (el) {
      var k = el.getAttribute('data-cset-pol');
      if (el.value !== BUILTIN_POLICY[k]) pol[k] = el.value;   // only what differs from the built-in
    });
    var eod = doc.getElementById('cset_eod');
    return {
      promiseChips: PROMISE_KEYS.filter(function (k) { var el = panel.querySelector('[data-cset-chip="' + k + '"]'); return el && el.checked; }),
      labelKinds: LABEL_KINDS.filter(function (k) { var el = panel.querySelector('[data-cset-kind="' + k + '"]'); return el && el.checked; }),
      labelPolicy: pol,
      endOfDay: eod ? eod.value : '',
    };
  }
  function onClick(e) {
    var t = e && e.target && e.target.closest ? e.target.closest('[data-cset="save"]') : null;
    if (!t || !canEdit()) return;
    var d = toDoc(picks(), tenant(), uid(), Date.now());
    if (d.error) { toast(d.error, 'error'); return; }
    if (!W.setDoc || !W.db) { toast('Not saved: still loading, try again in a moment', 'error'); return; }
    t.disabled = true;
    W.setDoc(ref(), d).then(function () {
      state.s = normalize(d); state.loaded = true;
      toast('Call Center choices saved', 'success');
      try { W.dispatchEvent(new CustomEvent('nbd:call-settings')); } catch (_) { /* old browser */ }
      render();
    }, function (err) {
      t.disabled = false;
      toast('Not saved: ' + ((err && err.code) || 'check your connection'), 'error');
    });
  }
  function hook() {
    var prev = W.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__csetWrapped) return;
    var wrapped = function () {
      var out = prev.apply(this, arguments);
      try { load().then(render); } catch (e) { /* never break the tab switch */ }
      return out;
    };
    Object.keys(prev).forEach(function (k) { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__csetWrapped = true;
    W.switchSettingsTab = wrapped;
  }

  W.NBDCallSettings = { get: function () { return state.s; }, load: load, render: render, _state: state };
  if (typeof W.addEventListener === 'function') W.addEventListener('nbd:company-profile-loaded', function () { try { load().then(render); } catch (e) { /* optional */ } });
  hook();
  try { load().then(render); } catch (e) { /* the tab hook paints it later */ }
})(typeof window !== 'undefined' ? window : null);
