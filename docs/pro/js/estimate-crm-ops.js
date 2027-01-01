// ============================================================
// NBD Pro — estimate-crm-ops.js
// Estimates-list row actions: duplicate / rename / assign / delete.
// Assign shows the one customer card (js/estimate-customer-link.js).
// ============================================================
//
// Rock 2 PR 6 (2026-08-06): split out of estimates.js verbatim.
// These are Firestore CRM operations with no pricing math in them,
// so they survive the classic engine's retirement. Keeping them
// here leaves estimates.js as classic-wizard code only.
//
// Loads inside the lazy `estimates` ScriptLoader bundle. The
// load-then-run stubs in dashboard-actions.js resolve these off
// window once the bundle settles.

// ══════════════════════════════════════════════════════════════
// Estimates list row actions — duplicate / rename / assign / delete
// Called from the delegated click handler in renderEstimatesList
// (dashboard.html). Each one reads window._estimates, mutates via
// the window._* Firestore helpers, and the list re-renders because
// loadEstimates() is called inside those helpers.
// ══════════════════════════════════════════════════════════════

// One duplicate per tap: a double tap used to write two copies (Save as copy
// in the V2 builder has the same guard, estimate-v2-ui.js _copyBusy).
const _duplicating = new Set();
async function duplicateEstimateAction(id) {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  if (typeof window._duplicateEstimate !== 'function') {
    showToast('Duplicate not available — reload the page', 'error');
    return;
  }
  const src = (window._estimates || []).find(e => e.id === id);
  if (!src) { showToast('Estimate not found', 'error'); return; }
  // An old one is read and print only (flag oldEstimatesReadOnly): a copy could not be changed either.
  if (typeof window._oldEstimateLocked === 'function' && window._oldEstimateLocked(src)) {
    showToast('An estimate in the old format can\'t be copied. Use "Make a new estimate from this".', 'info');
    window.viewEstimate(id);
    return;
  }
  if (_duplicating.has(id)) return;
  _duplicating.add(id);
  let newId = null;
  try { newId = await window._duplicateEstimate(id); }
  finally { _duplicating.delete(id); }
  if (!newId) { showToast('Failed to duplicate', 'error'); return; }
  // The copy has no customer, so it starts with none of the first one's details
  // either (a send would otherwise go to them): name, address, email, phone,
  // claim details and photos, and a name that only repeats them.
  const Link = window.NBDEstimateCustomerLink;
  const clean = (Link && typeof Link.blankDetails === 'function') ? Link.blankDetails(src)
    : { owner: '', addr: '', customerEmail: '', customerPhone: '', claim: null, photos: [] };
  let cleared = false;
  try {
    if (window.db && typeof window.doc === 'function' && typeof window.updateDoc === 'function') {
      await window.updateDoc(window.doc(window.db, 'estimates', newId), clean);
      cleared = true;
      (window._estimates || []).forEach(e => { if (e && e.id === newId) Object.assign(e, clean); });
    }
  } catch (_) { /* said below */ }
  if (cleared) showToast('\u2713 Estimate duplicated', 'success');
  else showToast('Copied, but the copy still has the first customer\'s details. Open the copy and clear them before you assign it.', 'error');
}

async function renameEstimateAction(id) {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const src = (window._estimates || []).find(e => e.id === id);
  if (!src) { showToast('Estimate not found', 'error'); return; }
  const current = src.name || src.addr || '';
  // QA 2026-06-21 #7: native prompt() is BLOCKED in iOS standalone (PWA) mode,
  // so rename silently no-op'd there while delete/duplicate worked (they use
  // nbdConfirm). Prefer the modal nbdPrompt (defined by standalone-compat.js in
  // standalone mode) and fall back to native prompt in a normal browser.
  // eslint-disable-next-line no-alert
  const next = (typeof window.nbdPrompt === 'function')
    ? await window.nbdPrompt('Rename estimate:', current)
    : window.prompt('Rename estimate:', current);
  if (next === null) return;  // user hit Cancel
  const trimmed = String(next).trim();
  if (!trimmed) { showToast('Name cannot be empty', 'error'); return; }
  // Registry-only (Globals Tranche 3 T3-C, 2026-09-18), not a bare window global.
  var _nbdReg = window.__NBD_CALL_REGISTRY;
  if (!_nbdReg || typeof _nbdReg._renameEstimate !== 'function') {
    showToast('Rename not available', 'error');
    return;
  }
  const ok = await _nbdReg._renameEstimate(id, trimmed);
  if (ok) showToast('\u2713 Renamed', 'success');
  else showToast('Failed to rename', 'error');
}

async function assignEstimateAction(id) {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const src = (window._estimates || []).find(e => e.id === id);
  if (!src) { showToast('Estimate not found', 'error'); return; }
  // One card for every list (js/estimate-customer-link.js): pick or search a
  // customer, make a new one from the estimate, or Unassign.
  const Link = window.NBDEstimateCustomerLink;
  if (!Link || typeof Link.pickAndAssign !== 'function') { showToast('Reload the page and try again.', 'error'); return; }
  const r = await Link.pickAndAssign(id, src);
  if (r) showToast(r.message, r.ok ? (r.kind || 'success') : 'error');
}

async function deleteEstimateAction(id) {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const src = (window._estimates || []).find(e => e.id === id);
  if (!src) { showToast('Estimate not found', 'error'); return; }
  const label = src.name || src.addr || 'this estimate';
  const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  // _deleteEstimate is a SOFT delete since R5-8-2 (#2286): it archives the
  // estimate (sets its deleted flag), drops it from the estimate lists and the lead's
  // pipeline totals, and re-points the lead's primary estimate. "This cannot
  // be undone" described the old deleteDoc and is no longer true.
  if (!(await _ask('Archive "' + label + '"? It will be removed from your estimate lists and from this customer\'s totals.'))) return;
  // Registry-only (Globals Tranche 3 T3-C, 2026-09-18), not a bare window global.
  var _nbdReg = window.__NBD_CALL_REGISTRY;
  if (!_nbdReg || typeof _nbdReg._deleteEstimate !== 'function') {
    showToast('Archive not available', 'error');
    return;
  }
  const ok = await _nbdReg._deleteEstimate(id);
  if (ok) showToast('\u2713 Estimate archived', 'success');
  else showToast('Failed to archive', 'error');
}

// ══ Window Scope Exposures ══════════════════════════════════
window.duplicateEstimateAction = duplicateEstimateAction;
window.renameEstimateAction = renameEstimateAction;
window.assignEstimateAction = assignEstimateAction;
window.deleteEstimateAction = deleteEstimateAction;
