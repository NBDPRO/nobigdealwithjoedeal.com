/**
 * estimate-scope-settings.js — Settings > Company Profile > Estimate scope.
 * Dashboard-only (the customer page never loads it). The form <-> profile
 * mapping and the glue for the four boxes. Loaded lazily from
 * tenant-account-ui.js, a few requests after Settings opens, so the form can be
 * filled, and Save pressed, before this file arrives (see "Form glue" below).
 */
(function () {
  'use strict';

  // ── Estimate scope settings (TAMKO summit, 2026-12-09) ───────────
  // Pure form <-> profile mapping for Settings > Company Profile > Estimate scope.
  // Stored at companyProfile.estimateScope; read by estimate-scope-standard.js.
  // Money is CENTS. Decking per sheet is NOT here: it is the existing
  // paymentTerms.deckingPerSheetCents (Settings > Payment Terms). Blank = unset:
  // the estimate then states no sweep number beyond its default, no rate and the
  // standard not-included list. Written only when a box is filled in, or to clear
  // one that is set now, so a company that never touches it stores nothing.
  // The form holds the bounds firestore.rules enforces (a rate is 1 to 999999 cents), so a value the rule would deny
  // is stopped here with a message that names the box, instead of failing the whole Company Profile save.
  const _MAX_RATE_CENTS = 999999;
  const _MAX_LINE_CHARS = 300;   // one not-included line. The rules cannot check this, so the form is the only check.
  function _scopeCents(txt) {
    const t = String(txt == null ? '' : txt).replace(/[$\s]/g, '');
    if (t === '') return { cents: null };
    // Digits, a comma only as a thousands separator ("1,200"), a dot before at most two decimals. "85,00" is refused:
    // read as a thousands comma it would store a hundred times what was meant.
    if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(t)) return { bad: true };
    const parts = t.replace(/,/g, '').split('.');
    const c = Number(parts[0]) * 100 + (parts[1] ? Number((parts[1] + '0').slice(0, 2)) : 0);
    if (c > _MAX_RATE_CENTS) return { bad: true, tooBig: true };
    return c > 0 ? { cents: c } : { bad: true };
  }
  function _rateError(name, r, like) {
    return name + (r.tooBig ? ' rate must be 9,999.99 or less' : ' rate must be a dollar amount above zero, like ' + like);
  }
  window._estimateScopeFromForm = function (form, current) {
    const f = form || {};
    const now = (current && typeof current === 'object') ? current : {};
    const nowRates = (now.changeOrderRates && typeof now.changeOrderRates === 'object') ? now.changeOrderRates : {};
    const layer = _scopeCents(f.extraLayer), fascia = _scopeCents(f.fascia);
    const errors = [];
    if (layer.bad) errors.push(_rateError('Extra layer', layer, '42.50'));
    if (fascia.bad) errors.push(_rateError('Fascia', fascia, '9.75'));
    const sweepTxt = String(f.sweepPasses == null ? '' : f.sweepPasses).trim();
    let sweep = null;
    if (sweepTxt !== '') {
      const n = Number(sweepTxt);
      if (Number.isInteger(n) && n >= 1 && n <= 10) sweep = n; else errors.push('Magnetic sweeps must be a whole number from 1 to 10');
    }
    const lines = String(f.notIncluded == null ? '' : f.notIncluded).split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    const notIncluded = lines.length ? lines.slice(0, 20) : null;
    if (notIncluded && notIncluded.some(function (l) { return l.length > _MAX_LINE_CHARS; })) errors.push('Each not-included line must be ' + _MAX_LINE_CHARS + ' characters or fewer');
    if (errors.length) return { error: errors[0], write: null };
    const hadAny = now.magneticSweepPasses != null || Array.isArray(now.notIncluded) ||
      nowRates.extraLayerPerSquareCents != null || nowRates.fasciaPerLinearFootCents != null;
    if (sweep === null && notIncluded === null && layer.cents === null && fascia.cents === null && !hadAny) return { error: null, write: null };
    return { error: null, write: {
      magneticSweepPasses: sweep,
      changeOrderRates: { extraLayerPerSquareCents: layer.cents, fasciaPerLinearFootCents: fascia.cents },
      notIncluded: notIncluded
    } };
  };
  window._estimateScopeToForm = function (profile) {
    const s = (profile && profile.estimateScope && typeof profile.estimateScope === 'object') ? profile.estimateScope : {};
    const r = (s.changeOrderRates && typeof s.changeOrderRates === 'object') ? s.changeOrderRates : {};
    const money = function (c) { return Number.isInteger(c) && c > 0 ? (c / 100).toFixed(2).replace(/\.00$/, '') : ''; };
    return {
      sweepPasses: Number.isInteger(s.magneticSweepPasses) && s.magneticSweepPasses > 0 ? String(s.magneticSweepPasses) : '',
      extraLayer: money(r.extraLayerPerSquareCents),
      fascia: money(r.fasciaPerLinearFootCents),
      notIncluded: Array.isArray(s.notIncluded) ? s.notIncluded.filter(function (l) { return typeof l === 'string'; }).join('\n') : ''
    };
  };

  // ── Form glue (moved here from dashboard-bootstrap.module.js, 2026-12-10) ──
  // The bootstrap module calls _estimateScopeFill when it fills the Company Profile form and
  // _estimateScopeRead when Save is pressed. This file can arrive after the form was filled, so it also
  // fills the boxes itself: when it loads, and when the server's copy of the profile lands.
  // The rule for Save: a blank box clears a stored value only after the boxes have shown the profile
  // loaded from the server. Before that a blank box means "not shown yet", so only typed values are written.
  const _BOXES = { sweepPasses: 'cp_scope_sweepPasses', extraLayer: 'cp_scope_extraLayer', fascia: 'cp_scope_fascia', notIncluded: 'cp_scope_notIncluded' };
  const _put = {};       // what this file last put in each box
  let _shown = false;    // the boxes have shown the server's copy of the profile
  // "As low as" monthly payment switch (Settings > Company Profile > Financing, Joe 2026-12-17): stored at the top
  // level as companyProfile.showMonthlyPaymentLine, true or absent. Off unless ticked. Read by estimate-scope-standard.js
  // monthlyLine. Same rule as the boxes: a tick the person changed is left alone on a partial refill.
  const _MONTHLY_BOX = 'cp_showMonthlyPaymentLine';
  let _putMonthly = false;
  // The switch is built here, not in dashboard.html, to keep the page under its boot budget. It goes right after the
  // tier 2 row in the Financing panel. Built once; nothing is built if that row is not on the page.
  function _ensureMonthlyBox() {
    if (document.getElementById(_MONTHLY_BOX) || typeof document.createElement !== 'function') return;
    const badge = document.getElementById('cp_tier2_badge');
    const row = badge && badge.parentNode && badge.parentNode.parentNode;
    if (!row || !row.parentNode) return;
    const wrap = document.createElement('div'); wrap.className = 'sf';
    const label = document.createElement('label');
    const box = document.createElement('input'); box.type = 'checkbox'; box.id = _MONTHLY_BOX; box.className = 'ac-orange';
    label.appendChild(box);
    label.appendChild(document.createTextNode(' Show an \u201Cas low as\u201D monthly payment on estimates'));
    const hint = document.createElement('p'); hint.className = 'fs-11';
    hint.textContent = 'Off unless you tick it. It prints only when a partner name is set and a tier above has a real APR and term. The lender sets the actual rate, term and payment.';
    wrap.appendChild(label); wrap.appendChild(hint);
    row.parentNode.insertBefore(wrap, row.nextSibling);
  }
  window._estimateScopeEnsureMonthlyBox = _ensureMonthlyBox;
  function _fillBoxes(profile, all) {
    _ensureMonthlyBox();
    const f = window._estimateScopeToForm(profile);
    Object.keys(_BOXES).forEach(function (k) {
      const el = document.getElementById(_BOXES[k]);
      if (!el) return;
      // all = the whole form is being refilled (tab opened, Reload, Reset). Otherwise a box the person typed in is left alone.
      if (all || el.value === (_put[k] || '')) { el.value = f[k]; _put[k] = f[k]; }
    });
    const mb = document.getElementById(_MONTHLY_BOX);
    if (mb && (all || mb.checked === _putMonthly)) { mb.checked = !!(profile && profile.showMonthlyPaymentLine === true); _putMonthly = mb.checked; }
    _shown = window._companyProfileLoaded === true;
  }
  // What Save writes for the switch: true when ticked; false only to turn off a stored true once the form has shown the
  // server's copy; otherwise undefined (write nothing), so a company that never ticks it stores nothing.
  window._monthlyLineFromForm = function (checked, current, shown) {
    if (checked === true) return true;
    return (shown && current === true) ? false : undefined;
  };
  window._estimateScopeFill = function (profile) { _fillBoxes(profile, true); };
  // The typed values only: every clear (null) is dropped.
  function _setOnly(w) {
    const out = {}, rates = {};
    if (w.magneticSweepPasses != null) out.magneticSweepPasses = w.magneticSweepPasses;
    Object.keys(w.changeOrderRates).forEach(function (k) { if (w.changeOrderRates[k] != null) rates[k] = w.changeOrderRates[k]; });
    if (Object.keys(rates).length) out.changeOrderRates = rates;
    if (w.notIncluded != null) out.notIncluded = w.notIncluded;
    return Object.keys(out).length ? out : null;
  }
  window._estimateScopeRead = function () {
    if (!document.getElementById(_BOXES.sweepPasses)) return { error: null, write: null };
    const form = {};
    Object.keys(_BOXES).forEach(function (k) { const el = document.getElementById(_BOXES[k]); form[k] = el ? el.value : ''; });
    const res = window._estimateScopeFromForm(form, window._companyProfile && window._companyProfile.estimateScope);
    if (res.write && !_shown) res.write = _setOnly(res.write);
    const mb = document.getElementById(_MONTHLY_BOX);
    if (mb) res.monthlyLine = window._monthlyLineFromForm(mb.checked === true, window._companyProfile && window._companyProfile.showMonthlyPaymentLine, _shown);
    return res;
  };

  // "NBD defaults" (Jo, 2026-12-09): fills the two change-order rates for NBD only; the person still presses Save, so
  // nothing is written from here. Shown to NBD's own owner or admin, never to another company. "NBD" is decided by
  // the signed-in company (company-profile.js _isNbdPlatformTenant), not by the brand: a company that has not set a
  // legal name yet has an NBD-looking brand. Not known yet means hidden.
  window._estimateScopeNbdDefaults = function () { return { extraLayer: '85', fascia: '14' }; };
  function _nbdDefaultsAllowed() {
    const W = window, c = W._userClaims || {}, uid = (W._user && W._user.uid) || '';
    const role = String(c.role || '').toLowerCase();
    const canEdit = role === 'company_admin' || role === 'admin' ||
      (role !== 'viewer' && role !== 'sales_rep' && role !== 'manager' && !!uid && (!c.companyId || c.companyId === uid));
    let nbd = false;
    try { nbd = typeof W._isNbdPlatformTenant === 'function' && W._isNbdPlatformTenant() === true; } catch (e) { nbd = false; }
    return canEdit && nbd;
  }
  function _syncNbdDefaults() {
    const btn = document.getElementById('cp_scope_nbdDefaults'), note = document.getElementById('cp_scope_nbdDefaultsNote');
    if (!btn) return;
    const show = _nbdDefaultsAllowed();
    btn.hidden = !show;
    if (note) note.hidden = !show;
    // The two rates are written on the button here, for NBD only: the page every company loads names no NBD rate.
    if (show) { const d = window._estimateScopeNbdDefaults(); btn.textContent = 'Fill NBD defaults ($' + d.extraLayer + ' per square, $' + d.fascia + ' per foot)'; }
  }
  document.addEventListener('click', function (e) {
    const t = e.target && e.target.closest ? e.target.closest('#cp_scope_nbdDefaults') : null;
    if (!t || !_nbdDefaultsAllowed()) return;
    const d = window._estimateScopeNbdDefaults();
    const layer = document.getElementById('cp_scope_extraLayer'), fascia = document.getElementById('cp_scope_fascia');
    if (layer) layer.value = d.extraLayer;
    if (fascia) fascia.value = d.fascia;
    if (typeof window.showToast === 'function') window.showToast('NBD defaults filled. Press Save to keep them.', 'info');
  });
  window.addEventListener('nbd:company-profile-loaded', function () { _syncNbdDefaults(); _fillBoxes(window._companyProfile, false); });
  const _prevTab = window.switchSettingsTab;
  if (typeof _prevTab === 'function' && !_prevTab.__scopeWrapped) {
    const wrapped = function () { const out = _prevTab.apply(this, arguments); try { _syncNbdDefaults(); } catch (e) { /* never break the tab switch */ } return out; };
    Object.keys(_prevTab).forEach(function (k) { try { wrapped[k] = _prevTab[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__scopeWrapped = true;
    window.switchSettingsTab = wrapped;
  }
  try { _syncNbdDefaults(); } catch (e) { /* the tab hook shows it later */ }
  // The form may have been filled before this file arrived: show the stored values now.
  try { _fillBoxes(window._companyProfile, false); } catch (e) { /* the next form fill does it */ }

})();
