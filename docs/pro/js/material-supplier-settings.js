/**
 * material-supplier-settings.js — Settings › Company Profile › "Material supplier"
 * (J-060, 2026-12-25).
 *
 * companyProfile.materialSupplier: the supplier a new material order starts with
 * when it is filled in from a signed estimate (signed-paperwork.js). Blank until
 * the company sets one, and any order or line can name another. No supplier is
 * named in the code for any company.
 *
 * The panel is built here, under the Letterhead panel (found by
 * #cp_businessLicense), so dashboard.html carries no new markup. Loaded from
 * tenant-account-ui.js in the lazy `tenantsettings` bundle. Saves through
 * window._saveCompanyProfile (a merge of this one top-level field).
 */
(function (W) {
  'use strict';
  const doc = W && W.document;
  if (!doc || W.NBDMaterialSupplier) return;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 80);
  const toast = (m, k) => { if (typeof W.showToast === 'function') W.showToast(m, k); };
  /** The owner (solo, or the company keyed by their uid) or a company admin: the companyProfile writers. */
  function canEdit() {
    const c = W._userClaims || {}, uid = (W._user && W._user.uid) || '', r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }

  let panel = null;
  function render() {
    const anchor = doc.getElementById('cp_businessLicense');
    const host = anchor && anchor.closest ? anchor.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      host.parentNode.insertBefore(panel, host.nextElementSibling || null);
      panel.addEventListener('click', (e) => { if (e.target && e.target.id === 'cp_materialSupplierSave' && canEdit()) save(); });
    }
    const L = W.NBDProductionLogic, edit = canEdit();
    panel.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">Optional. New material orders filled in from a signed estimate start with this supplier.</div>'
      + '<div class="panel-title">Material supplier</div></div></div>'
      + '<div class="panel-body"><div class="sf"><label for="cp_materialSupplier">Supplier</label>'
      + '<input type="text" id="cp_materialSupplier" maxlength="80" list="cp_materialSupplierList" autocomplete="off" placeholder="Not set" value="' + esc(clean((W._companyProfile || {}).materialSupplier)) + '"' + (edit ? '' : ' disabled') + '>'
      + '<datalist id="cp_materialSupplierList">' + ((L && L.STORES) || []).map((s) => '<option value="' + esc(s) + '"></option>').join('') + '</datalist></div>'
      + '<p class="fs-11">You can change the supplier on any order, or on one line of it. Nothing is ordered by itself.</p>'
      + (edit ? '<div><button type="button" class="btn btn-ghost" id="cp_materialSupplierSave">Save supplier</button></div>' : '<p class="fs-11">Only the owner or an admin can change this.</p>') + '</div>';
  }
  function save() {
    const v = clean((doc.getElementById('cp_materialSupplier') || {}).value);
    if (typeof W._saveCompanyProfile !== 'function') { toast('Not saved: the company profile is still loading', 'error'); return; }
    Promise.resolve().then(() => W._saveCompanyProfile({ materialSupplier: v })).then(
      () => { toast(v ? 'Supplier saved' : 'Supplier removed', 'success'); render(); },
      (err) => toast('Supplier not saved: ' + ((err && err.message) || 'error'), 'error'));
  }

  function hook() {
    const prev = W.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__matsupWrapped) return;
    const wrapped = function () { const out = prev.apply(this, arguments); try { render(); } catch (e) { /* never break the tab switch */ } return out; };
    Object.keys(prev).forEach((k) => { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__matsupWrapped = true;
    W.switchSettingsTab = wrapped;
  }
  if (typeof W.addEventListener === 'function') W.addEventListener('nbd:company-profile-loaded', () => { try { render(); } catch (e) { /* the tab hook paints it later */ } });
  W.NBDMaterialSupplier = { render, save, clean };
  hook();
  try { render(); } catch (e) { /* the tab hook paints it later */ }
})(typeof window !== 'undefined' ? window : null);
