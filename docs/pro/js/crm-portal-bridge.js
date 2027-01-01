/**
 * crm-portal-bridge.js — bulk operations, trash drawer, prospect
 * promote, and SMS helpers.
 *
 * Extracted from crm.js (Step 4b — 2026-05-16) as one of four
 * sibling modules. Load order is critical and locked in
 * dashboard.html:
 *
 *   leads → pipeline → snooze → portal-bridge → crm (shim)
 *
 * This file holds:
 *   - the NBDStore-backed bulk-selection model
 *     (getBulkSelected / updateBulkSelection / toggleBulkMode /
 *     exitBulkMode / toggleCardSelection / selectAllVisibleLeads /
 *     clearBulkSelection / updateBulkToolbar)
 *   - bulk actions (bulkMoveStage / bulkDelete / bulkAssignField
 *     and its bulkAssignCarrier / bulkAssignDamage /
 *     bulkAssignSource / bulkAssignJobType wrappers, bulkSnoozeLeads)
 *   - the writeBatch chunker (commitBulkLeadOp)
 *   - misc CRM helpers (restoreCrmSearch / scrollToFollowUps /
 *     isOverdue)
 *   - editLead / deleteLead + the delete-confirm modal helpers
 *   - the deleted-leads drawer (openDeletedDrawer /
 *     renderDeletedDrawer / restoreDeletedLead /
 *     permanentDeleteLead / refreshTrashBadge)
 *   - prospect surface (window.toggleProspectsView /
 *     window.promoteProspect)
 *   - booking-link + follow-up SMS helpers (window._repBookingUrl /
 *     window.sendBookingSMS / window.sendFollowUpSMS)
 *
 * "portal-bridge" in the module name refers to this file owning the
 * link between the CRM and the homeowner portal (sendBookingSMS /
 * _repBookingUrl) plus the bulk surface reps use to clean up batches
 * of leads before sending. It references the Firebase shim consts
 * (col, _serverTimestamp, …) declared in crm-leads.js as outer-
 * scope globals (classic-script sibling scope).
 *
 * Globals Tranche 2c-3 (2026-07-07): the whole file is IIFE-wrapped so
 * its top-level names no longer auto-attach to `window`. Bare reads of
 * OTHER files' globals (showToast, moveCard, renderLeads, escHtml,
 * _serverTimestamp, …) still resolve through the outer/global scope, so
 * only this file's OWN exports change. Names with live cross-file
 * consumers are re-exported explicitly at the bottom (crm.js no longer
 * re-exports them); the 11 markup-only handlers register in
 * window.__NBD_CALL_REGISTRY (dispatched FIRST by dashboard-ui.js
 * _nbdResolveCall) and are removed from _NBD_CALL_ALLOWLIST. See
 * docs/dev/dashboard-decomposition-plan.md.
 */
(function () {


// ═══════════════════════════════════════════════════════════════
// BULK ACTIONS SYSTEM
//
// Selection state lives at `leads.bulkSelected` in NBDStore (see
// docs/pro/js/state-store.js). The legacy `window._bulkSelected`
// global is mirrored read-only via store.bind so any older read
// site keeps working during migration. All writes go through
// updateBulkSelection() which swaps the Set ref to trigger
// subscriber notify (mutate-in-place would identity-equal and
// be silently ignored by the store).
//
// Bulk toolbar now refreshes via a store subscriber rather than
// every call site remembering to call updateBulkToolbar() — the
// pattern matches the photos.selected migration in PR #76.
// ═══════════════════════════════════════════════════════════════

window._bulkMode = false;
if (window.NBDStore) {
  window.NBDStore.set('leads.bulkSelected', new Set());
  window.NBDStore.bind('_bulkSelected', 'leads.bulkSelected');
  window.NBDStore.subscribe('leads.bulkSelected', function () {
    if (typeof updateBulkToolbar === 'function') updateBulkToolbar();
  });
} else {
  window._bulkSelected = window._bulkSelected || new Set();
}

function getBulkSelected() {
  return (window.NBDStore && window.NBDStore.get('leads.bulkSelected'))
    || window._bulkSelected
    || new Set();
}

function updateBulkSelection(mutate) {
  const prev = getBulkSelected();
  const next = new Set(prev);
  mutate(next);
  if (window.NBDStore) {
    window.NBDStore.set('leads.bulkSelected', next);
  } else {
    window._bulkSelected = next;
    if (typeof updateBulkToolbar === 'function') updateBulkToolbar();
  }
}

function toggleBulkMode() {
  window._bulkMode = !window._bulkMode;
  const btn = document.getElementById('bulkModeBtn');
  const kanbanBoard = document.querySelector('.kanban-board');

  if (window._bulkMode) {
    fillBulkStageSelect();
    if (btn) { btn.textContent = 'Cancel'; btn.classList.add('btn-orange'); btn.classList.remove('btn-ghost'); }
    if (kanbanBoard) kanbanBoard.classList.add('bulk-mode-active');
  } else {
    if (btn) { btn.textContent = 'Select'; btn.classList.remove('btn-orange'); btn.classList.add('btn-ghost'); }
    if (kanbanBoard) kanbanBoard.classList.remove('bulk-mode-active');
    clearBulkSelection();
  }
}

// The "Move to stage" list follows the tenant's pipeline: window.STAGE_META
// (re-pointed by applyPipelineConfig) gives each stage its own label, adds
// custom stages and leaves hidden ones out. It offers the current board's
// columns (window._stageKeys), the stages the selected cards sit on; every
// visible stage only when no board has rendered. Without STAGE_META the
// markup's static options stay. A stage already picked stays picked (CRM
// audit 2026-11-06, PL-F21).
function fillBulkStageSelect() {
  const sel = document.getElementById('bulkStageSelect');
  const meta = window.STAGE_META;
  if (!sel || !meta || typeof meta !== 'object') return;
  const board = Array.isArray(window._stageKeys) && window._stageKeys.length ? window._stageKeys : Object.keys(meta);
  const keys = board.filter((k, i) => meta[k] && !meta[k].hidden && board.indexOf(k) === i);
  if (!keys.length) return;
  const keep = sel.value;
  while (sel.options.length > 1) sel.remove(1);
  keys.forEach((k) => {
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = meta[k].label || k;
    sel.appendChild(opt);
  });
  sel.value = keys.includes(keep) ? keep : '';
}

// Force-exit bulk mode regardless of current state. Called on view changes
// so a bulk selection started on the kanban can't bleed into another view's
// click handlers.
function exitBulkMode() {
  if (!window._bulkMode) return;
  window._bulkMode = false;
  const btn = document.getElementById('bulkModeBtn');
  const kanbanBoard = document.querySelector('.kanban-board');
  if (btn) { btn.textContent = 'Select'; btn.classList.remove('btn-orange'); btn.classList.add('btn-ghost'); }
  if (kanbanBoard) kanbanBoard.classList.remove('bulk-mode-active');
  clearBulkSelection();
}

function toggleCardSelection(leadId) {
  if (!window._bulkMode) return;

  // Selection is per CUSTOMER (a set of lead ids) and bulk actions act on the
  // customer, so highlight EVERY card of that customer. A customer with two job
  // cards used to light up only the first card in DOM order — tick the second
  // job and the first one lit (CRM audit 2026-11-06, PL-F12).
  const cards = Array.prototype.slice.call(document.querySelectorAll(`.k-card[data-id="${leadId}"]`));
  if (!cards.length) return;

  const sel = getBulkSelected();
  const isSelectedNow = !sel.has(leadId);
  updateBulkSelection(function (next) {
    if (next.has(leadId)) next.delete(leadId);
    else next.add(leadId);
  });
  cards.forEach(function (c) { c.classList.toggle('bulk-selected', isSelectedNow); });
  // updateBulkToolbar runs via store subscriber when NBDStore is
  // present; manual fallback otherwise.
  if (!window.NBDStore) updateBulkToolbar();
}

// Select every currently-rendered (visible) kanban card. Matches
// the kanban filter — anything filtered out via search/stage isn't
// in the DOM, so it isn't selected. Joe's most common need is "all
// cards in this column" or "all visible after filter".
function selectAllVisibleLeads() {
  if (!window._bulkMode) return;
  const cards = document.querySelectorAll('.kanban-board .k-card');
  if (!cards.length) {
    if (typeof showToast === 'function') showToast('No leads visible to select', 'info');
    return;
  }
  updateBulkSelection(function (next) {
    cards.forEach(function (c) {
      const id = c.dataset.id;
      if (id) next.add(id);
    });
  });
  cards.forEach(function (c) { c.classList.add('bulk-selected'); });
  if (!window.NBDStore) updateBulkToolbar();
}

function updateBulkToolbar() {
  const count = getBulkSelected().size;
  const toolbar = document.getElementById('bulkActionBar');
  const countSpan = document.getElementById('bulkSelectedCount');

  if (countSpan) countSpan.textContent = count + ' selected';

  if (!toolbar) return;
  if (count > 0) {
    toolbar.classList.add('active');
    toolbar.style.display = 'flex';
  } else {
    toolbar.classList.remove('active');
    toolbar.style.display = 'none';
  }
}

function clearBulkSelection() {
  updateBulkSelection(function (next) { next.clear(); });
  document.querySelectorAll('.k-card.bulk-selected').forEach(card => {
    card.classList.remove('bulk-selected');
  });
  if (!window.NBDStore) updateBulkToolbar();
}

async function bulkMoveStage() {
  const stageSelect = document.getElementById('bulkStageSelect');
  const newStage = stageSelect.value;

  if (!newStage) {
    showToast('Please select a stage', 'error');
    return;
  }

  // Wave 103: read selection through getBulkSelected() so the
  // NBDStore-backed selection is honored. Previously this read
  // `window._bulkSelected` directly, which becomes stale when the
  // store replaces the reference on every mutation. The guard
  // could pass with stale `.size === 0` while the store held a
  // real selection — bulk-move on zero cards or wrong cards.
  const sel = getBulkSelected();
  if (sel.size === 0) {
    showToast('No cards selected', 'error');
    return;
  }

  const _label = (typeof window.stageLabel === 'function' && window.stageLabel(newStage)) || newStage;
  const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await _ask(`Move ${sel.size} lead(s) to "${_label}"?`))) {
    return;
  }

  const selectedIds = Array.from(sel);
  const _nameOf = (l) => ((l && ((l.firstName || '') + ' ' + (l.lastName || '')).trim()) || (l && l.address) || 'a lead');

  try {
    // Wave 103: collect failures separately so we can report
    // partial success accurately. Previously a mid-loop failure
    // jumped straight to the catch and the toast claimed all
    // moves succeeded — but the first N had committed and N+1
    // through M had not. Cards 1-N were silently in the new
    // stage, cards N+1 to M still in the old. No way for the
    // rep to know which.
    //
    // moveCard returns true ONLY when the move committed; a refusal (the
    // destination's required fields, a teammate's lead, a cancelled prompt)
    // or a rolled-back write returns undefined and never throws. Counting
    // "no throw" as moved toasted "Moved 2 lead(s)" for two leads the
    // required-field gate had refused (CRM sweep R13, 2026-09-28). Those are
    // checked up front here instead: moveCard would open the lead modal for
    // each one in turn, and only the last would stay on screen.
    const failures = [];
    const needFields = [];
    const _lost = /^lost$/i.test(String(newStage));
    const _destKey = typeof window.normalizeStage === 'function' ? window.normalizeStage(newStage) : newStage;
    let already = 0;
    for (const leadId of selectedIds) {
      const lead = (window._leads || []).find((l) => l && l.id === leadId);
      // Already there: skip. Re-committing the same stage re-ran its entry
      // automations (a second "stage email ready", stage tasks) for a lead
      // that never moved.
      if (lead && (lead._stageKey || lead.stage) === _destKey) { already++; continue; }
      if (!_lost && lead && typeof window.missingRequiredFields === 'function'
          && window.missingRequiredFields({ ...lead, stage: newStage }).length > 0) {
        needFields.push(_nameOf(lead));
        continue;
      }
      let moved = false;
      try { moved = (await moveCard(leadId, newStage)) === true; }
      catch (err) { console.warn('[bulkMoveStage] failed for', leadId, err); }
      if (!moved) failures.push(leadId);
    }

    // Clear selection and exit bulk mode regardless — partial
    // success still moved at least some cards, and re-trying the
    // failed ones via individual drag is the cleaner UX.
    clearBulkSelection();
    toggleBulkMode();

    const movedCount = selectedIds.length - failures.length - needFields.length - already;
    const parts = [`Moved ${movedCount} of ${selectedIds.length} to ${_label}.`];
    if (already) parts.push(`${already} already there.`);
    if (needFields.length) {
      parts.push(`${needFields.length} need ${_label}'s required info first: ${needFields.slice(0, 3).join(', ')}${needFields.length > 3 ? '…' : ''}.`);
    }
    if (failures.length) parts.push(`${failures.length} not moved — open them to see why.`);
    showToast(parts.join(' '), (needFields.length || failures.length) ? 'error' : 'ok');
    return; // skip the outer catch — we handled failures explicitly
    
  } catch (error) {
    console.error('Bulk move error:', error);
    showToast('Some moves failed. Please try again.', 'error');
  }
}

async function bulkDelete() {
  const selSet = getBulkSelected();
  if (selSet.size === 0) {
    showToast('No cards selected', 'error');
    return;
  }
  // Managers do not delete leads (2026-11-14): the rules refuse the soft
  // delete on a lead the caller may not delete, and one refused update fails
  // the whole batch, the caller's own leads included. So only a clear yes goes
  // in (an id the cache can't vouch for is left out too), and nothing at all
  // while the claims load. Like commitBulkLeadOp's skip, say what stayed.
  if (!window._userClaims) { showToast(LEAD_ROLE_LOADING, 'error'); return; }
  const selectedIds = Array.from(selSet).filter((id) => _mayDeleteLead(id));
  const _notMine = selSet.size - selectedIds.length;
  if (!selectedIds.length) { showToast(NO_LEAD_DELETE + ' Nothing was deleted.', 'error'); return; }

  const _askDel = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await _askDel(`Delete ${selectedIds.length} lead(s)? They will be moved to the trash.`
    + (_notMine ? ` ${_notMine} you can't delete will stay.` : '')))) {
    return;
  }

  // writeBatch is atomic + 1 round-trip vs N for a serial loop. Caps
  // at 500 ops per batch (Firestore hard limit). Joe's biggest manual
  // selection in practice is ~30, but the chunk loop is here for the
  // someday-flat-CSV-import case that sweeps a few hundred dupes.
  if (!window.writeBatch || !window.db || !window.doc) {
    showToast('Bulk delete unavailable — Firestore not loaded', 'error');
    return;
  }

  try {
    const { applied } = await commitBulkLeadOp(selectedIds, function (batch, ref) {
      batch.update(ref, { deleted: true, deletedAt: _serverTimestamp() });
    });

    await loadLeads();
    clearBulkSelection();
    toggleBulkMode();
    showToast(`Deleted ${applied} lead(s)` + (_notMine ? ` · ${_notMine} skipped` : ''), 'ok');
  } catch (error) {
    console.error('Bulk delete error:', error);
    showToast('Bulk delete failed: ' + (error && error.message || 'unknown error'), 'error');
  }
}

// Apply a single field write to every selected lead via writeBatch.
// Used by bulkAssignCarrier + bulkAssignDamage. Field allowlist is
// enforced so a future caller can't accidentally bulk-write
// privileged fields (companyId, role, isAdmin) — those are blocked
// by firestore.rules anyway, but a client-side allowlist gives a
// faster failure than a write that the rules silently reject for
// the entire batch.
// Wave 32: extended allowlist — source + jobType are common
// post-import cleanup ops, e.g. fixing 50 imported leads' source
// to "Spring Hailstorm" or routing all cash deals to the cash
// pipeline at once.
// 'insCarrier', not 'carrier' (CRM sweep R14, 2026-09-28): the lead form,
// claim core, KY-law checks, photo report and card detail all read
// insCarrier FIRST, so a bulk-set 'carrier' was invisible wherever a carrier
// was already on file, and the Edit Lead form never showed it.
const BULK_LEAD_FIELDS = new Set(['insCarrier', 'damageType', 'followUp', 'tags', 'source', 'jobType']);

async function bulkAssignField(field, value, label) {
  if (!BULK_LEAD_FIELDS.has(field)) {
    console.error('Bulk field not allowlisted:', field);
    showToast('Bulk field not supported', 'error');
    return;
  }
  const selSet = getBulkSelected();
  if (selSet.size === 0) { showToast('No cards selected', 'error'); return; }

  const _askSet = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await _askSet(`Set ${label || field} on ${selSet.size} lead(s) to "${value}"?`))) return;

  if (!window.writeBatch || !window.db || !window.doc) {
    showToast('Bulk update unavailable — Firestore not loaded', 'error');
    return;
  }

  const ids = Array.from(selSet);
  try {
    const { applied } = await commitBulkLeadOp(ids, function (batch, ref) {
      const patch = {};
      patch[field] = value;
      patch.updatedAt = _serverTimestamp();
      batch.update(ref, patch);
    });

    // Optimistic local state update so the kanban reflects without
    // a full reload.
    (window._leads || []).forEach(function (l) {
      if (selSet.has(l.id)) l[field] = value;
    });
    if (typeof renderLeads === 'function') {
      renderLeads(window._leads, window._filteredLeads);
    }

    clearBulkSelection();
    toggleBulkMode();
    showToast(`Updated ${applied} lead(s) → ${label || field}: ${value}`, 'ok');
  } catch (error) {
    console.error('Bulk assign error:', error);
    showToast('Bulk update failed: ' + (error && error.message || 'unknown error'), 'error');
  }
}

async function bulkAssignCarrier() {
  const sel = document.getElementById('bulkCarrierSelect');
  const value = sel && sel.value;
  if (!value) { showToast('Pick a carrier first', 'error'); return; }
  return bulkAssignField('insCarrier', value, 'Carrier');
}

async function bulkAssignDamage() {
  const sel = document.getElementById('bulkDamageSelect');
  const value = sel && sel.value;
  if (!value) { showToast('Pick a damage type first', 'error'); return; }
  return bulkAssignField('damageType', value, 'Damage');
}

// Wave 32: bulk-set source — useful after a CSV import where the
// source column was missing or mis-labeled (e.g. all imports come
// in tagged 'Unknown' and need to be re-classified to 'Spring
// Hailstorm Campaign' or similar).
async function bulkAssignSource() {
  const sel = document.getElementById('bulkSourceSelect');
  const customEl = document.getElementById('bulkSourceCustom');
  // Prefer an explicit free-text entry if the rep typed one. Lets
  // them tag a custom campaign without needing to add it to the
  // dropdown first.
  const custom = customEl && customEl.value.trim();
  const value = custom || (sel && sel.value);
  if (!value) { showToast('Pick or type a source first', 'error'); return; }
  return bulkAssignField('source', value, 'Source');
}

// Wave 32: bulk-set jobType — primary use is post-import routing
// (e.g. an export from a finance CRM comes in flat, all rows need
// to be flagged jobType:'finance' so the kanban view filter picks
// them up correctly).
async function bulkAssignJobType() {
  const sel = document.getElementById('bulkJobTypeSelect');
  const value = sel && sel.value;
  if (!value) { showToast('Pick a job type first', 'error'); return; }
  return bulkAssignField('jobType', value, 'Job Type');
}

// Wave 37: bulk-snooze. Hands selected lead IDs to LeadSnooze.bulkPrompt
// which handles the modal + writeBatch commit + cache patch + clear-
// bulk-selection. We just gather + delegate.
async function bulkSnoozeLeads() {
  const selSet = getBulkSelected();
  if (selSet.size === 0) { showToast('No cards selected', 'error'); return; }
  if (!window.LeadSnooze || typeof window.LeadSnooze.bulkPrompt !== 'function') {
    showToast('Snooze module not loaded — refresh and try again', 'error');
    return;
  }
  window.LeadSnooze.bulkPrompt(Array.from(selSet));
}

// Chunk a single Firestore writeBatch op across an arbitrary list of
// lead ids. Each chunk is committed independently — a network blip
// on chunk 2 leaves chunks 0-1 committed and the toast surfaces a
// partial-failure error. Joe's manual selections (~30) fit in one
// chunk; the loop is defense for someday-larger sweeps.
async function commitBulkLeadOp(ids, applyToBatch) {
  // Team visibility (2026-07): staff kanbans can now SELECT teammate-owned
  // cards, but lead writes are rules-denied for non-owners — and a
  // writeBatch is atomic, so a single denied teammate doc would void the
  // whole chunk INCLUDING the caller's own leads. Filter to mutable leads
  // up front and say what was skipped instead of failing everything.
  const _me = window._user && window._user.uid;
  const _claims = window._userClaims || {};
  const _role = _claims.role || '';
  const _isPlatformAdmin = _role === 'admin';
  // Manager edit rights (2026-07): same-company staff can mutate any
  // tenant lead (matches the rules' staff-update clause), so their bulk
  // selections no longer skip teammate cards. Viewers stay filtered.
  const _isStaff = ['company_admin', 'manager'].includes(_role) && !!_claims.companyId;
  const _byId = new Map((window._leads || []).map(l => [l.id, l]));
  const mutable = ids.filter((id) => {
    const l = _byId.get(id);
    // Unknown-to-cache ids and legacy docs without userId keep the old
    // behavior — they only reach a non-owner's selection via cache
    // states the fetch already scopes.
    if (_isPlatformAdmin || !l || !l.userId || !_me) return true;
    if (l.userId === _me) return true;
    return _isStaff && l.companyId === _claims.companyId;
  });
  const skipped = ids.length - mutable.length;
  if (skipped > 0 && typeof window.showToast === 'function') {
    window.showToast(`Skipped ${skipped} teammate-owned lead${skipped === 1 ? '' : 's'} — only the owner can change them.`, 'info');
  }
  const CHUNK = 450; // Firestore hard limit is 500; leave headroom.
  for (let i = 0; i < mutable.length; i += CHUNK) {
    const slice = mutable.slice(i, i + CHUNK);
    const batch = window.writeBatch(window.db);
    for (const id of slice) {
      const ref = window.doc(window.db, 'leads', id);
      applyToBatch(batch, ref);
    }
    await batch.commit();
  }
  return { applied: mutable.length, skipped };
}


// Kept under its old name for the two boot-path callers. It no longer
// RESTORES anything (Jo, 2026-10-02: a search must not stick across a
// refresh); it only drops the value the old code saved, so a device that
// still holds one starts clean. renderLeads re-applies whatever is in the
// box itself, so a live data refresh mid-session keeps the current search.
function restoreCrmSearch(){
  try { localStorage.removeItem('nbd_crm_search'); } catch (_) {}
}

function scrollToFollowUps(){
  // #followUpAlerts is the inner list; the element renderLeads() shows/hides
  // is its container #followUpAlertsWrap (dashboard.html). Unhiding only the
  // inner div left the wrap display:none, so this scrolled to an invisible
  // target and the click appeared dead. Show + scroll the wrap when it has
  // rendered alerts.
  const wrap=document.getElementById('followUpAlertsWrap');
  const el=document.getElementById('followUpAlerts');
  if(!wrap||!el) return;
  if(el.children.length) wrap.style.display='block';
  if(wrap.style.display!=='none') wrap.scrollIntoView({behavior:'smooth'});
}

// Local-day parse (window.nbdFollowUpDay, crm-pipeline.js): a 'YYYY-MM-DD'
// read as UTC flagged a follow-up overdue on its own due date.
function isOverdue(d){ if(!d) return false; const dt=(typeof window.nbdFollowUpDay==='function')?window.nbdFollowUpDay(d):new Date(d); dt.setHours(0,0,0,0); const t=new Date(); t.setHours(0,0,0,0); return dt<t; }

// (exportLeadsCSV removed — canonical definition is in tools.js)

// Edit lead
// Save writes every field in this form, so it never opens on the saved copy the
// dashboard shows first (J-078): a change made on another device since then would
// be put back to its old value. It opens by itself when the server answers.
let _editWaiting = null;
function _editWhenFresh(id){
  const waiting = _editWaiting !== null;
  _editWaiting = id;
  if (typeof showToast === 'function') showToast('Getting the latest for this customer…', 'info');
  if (waiting) return;
  let tries = 0;
  (function look(){
    if (!window._savedCopyUp) { const want = _editWaiting; _editWaiting = null; editLead(want); return; }
    if (++tries < 120) { setTimeout(look, 250); return; }
    _editWaiting = null;
    if (typeof showToast === 'function') showToast('Couldn’t get the latest for this customer. Check your connection and try again.', 'error');
  })();
}
function editLead(id){
  if (window._savedCopyUp) { _editWhenFresh(id); return; }
  var _nbdReg = window.__NBD_CALL_REGISTRY;
  const l=(window._leads||[]).find(x=>x.id===id);
  if(!l) return;
  const setV=(eid,val)=>{ const e=document.getElementById(eid); if(e) e.value=val||''; };
  setV('lFname',l.firstName||l.fname||'');
  setV('lLname',l.lastName||l.lname||'');
  setV('lAddr',l.address||'');
  setV('lPhone',l.phone||'');
  setV('lEmail',l.email||'');
  setV('lStage', l._stageKey || l.stage || 'new');
  setV('lJobType', l.jobType || '');
  // Repopulate sub-type options for this job type BEFORE setting the value
  if (_nbdReg && typeof _nbdReg.refreshSubTypeAndTrades === 'function') {
    _nbdReg.refreshSubTypeAndTrades(l.jobType || '');
  }
  setV('lSubType', l.subType || '');
  // Restore selected trades on the chip UI
  if (_nbdReg && typeof _nbdReg.setSelectedTrades === 'function') {
    _nbdReg.setSelectedTrades(Array.isArray(l.trades) ? l.trades : []);
  }
  // A stored source the select has no option for — the server-written
  // funnel values ('Website — Contact form', 'Website — Inspection / Storm
  // tool', …) or 'Phone call' — rendered blank and Save wrote source: '' over
  // it (CRM audit 2026-11-06, PL-F02). Keep it selectable as an extra option,
  // marked so _leadModalReset (crm-leads.js) removes it on dismiss. The
  // vocabulary itself is unchanged.
  // Same for damage type, claim status, filed by, supplement and loan status
  // (J-052): D2D, the customer page, the claim editor and CSV import write
  // values these selects have no option for, and Save wiped them.
  ['source', 'damageType', 'claimStatus', 'claimFiledBy', 'supplementStatus', 'loanStatus'].forEach((f) => {
    const sel = document.getElementById('l' + f[0].toUpperCase() + f.slice(1)), val = l[f];
    if (!sel || !val || !sel.options) return;
    if (Array.prototype.some.call(sel.options, (o) => o.value === val)) return;
    const o = document.createElement('option');
    o.value = val; o.textContent = val; o.setAttribute('data-nbd-stored', '1');
    sel.appendChild(o);
  });
  setV('lSource',l.source||'Door Knock');
  setV('lReferralCode', l.redeemReferralCode||'');
  setV('lDamageType',l.damageType||'');
  setV('lClaimStatus',l.claimStatus||'No Claim');
  setV('lJobValue',l.jobValue||'');
  setV('lLeadCost',l.leadCost||'');
  setV('lFollowUp',l.followUp||'');
  setV('lInsCarrier',l.insCarrier||l.insuranceCarrier||'');
  // Insurance fields
  setV('lClaimNumber', l.claimNumber||'');
  setV('lClaimFiledBy', l.claimFiledBy||'');
  setV('lClaimSubmitted', l.claimSubmitted||'');
  setV('lClaimSubmittedDate', l.claimSubmittedDate||'');
  setV('lPolicyNumber', l.policyNumber||'');
  setV('lDateOfLoss', l.dateOfLoss||'');
  setV('lCarrierDecisionAt', l.carrierDecisionAt||'');
  setV('lEstimateAmount', l.estimateAmount||'');
  setV('lDeductible', l.deductibleOrOwedByHO||'');
  setV('lSupplementStatus', l.supplementStatus||'');
  setV('lScopeOfWork', l.scopeOfWork||'');
  // Finance fields
  setV('lFinanceCompany', l.financeCompany||'');
  setV('lLoanAmount', l.loanAmount||'');
  setV('lLoanStatus', l.loanStatus||'');
  setV('lPreQualLink', l.preQualLink||'');
  setV('lDriveUrl', l.driveFolderUrl||'');
  // Job fields
  setV('lScheduledDate', l.scheduledDate||'');
  // Arrival window (2026-09-29): the preset + start/length/days this lead
  // was saved with, or "All day" for one that has none.
  if (window.NBDScheduleWindowUI) window.NBDScheduleWindowUI.fill('l', l);
  setV('lScheduledWeek', l.scheduledDate ? '' : (l.scheduledWeek || ''));
  // Sub picker (production flow, 2026-10-04) — the roster sub, or the old
  // free-text crew name kept selectable so a re-save never wipes it.
  if (window.NBDProduction) window.NBDProduction.fillSubSelect('lSubId', l);
  // 2026-09-15 (Paperwork Filing) — checkboxes use .checked, not .value
  // (setV above would leave every one permanently checked: an unattributed
  // <input type="checkbox"> with no value= attribute reads "on" regardless
  // of checked state). Without this, saveLead()'s
  // `checked ? new Date().toISOString() : ''` would read every checkbox as
  // UNCHECKED on open (default DOM state) and silently WIPE an
  // already-filed timestamp on the next unrelated save (a phone-number fix,
  // say) — populate from the lead's real state so a re-save only refreshes
  // an already-true stamp, never blanks one.
  // The stored stamp rides on the checkbox (data-filed-at) so a re-save keeps
  // the day the paper was actually filed instead of re-stamping it with today
  // (CRM audit PL-F10, 2026-11-08). A Firestore Timestamp becomes ISO; any other
  // non-string value leaves it blank, and saveLead stamps now, as before.
  const setChecked = (eid, val) => {
    const e = document.getElementById(eid); if (!e) return;
    e.checked = !!val;
    if (e.dataset) e.dataset.filedAt = typeof val === 'string' ? val : (val && typeof val.toDate === 'function' ? val.toDate().toISOString() : '');
  };
  setChecked('lContractFiled', l.contractFiledAt);
  setChecked('lPermitFiled', l.permitFiledAt);
  setChecked('lAobFiled', l.aobFiledAt);
  setChecked('lWarrantyCertFiled', l.warrantyCertFiledAt);
  setChecked('lCocFiled', l.cocFiledAt);
  { const wa = document.getElementById('lWarrantyApplies'); if (wa) wa.checked = l.warrantyApplies === true; }
  // J-041: Funding / Work Type / Loss Cause / Property (and the Warranty
  // applies default for the Work Type).
  if (window.NBDJobClass) window.NBDJobClass.fillLeadFields(l);
  setV('lNotes',l.notes||'');
  const editId=document.getElementById('lEditId'); if(editId) editId.value=id;
  const title=document.getElementById('leadModalTitle'); if(title) title.textContent='Edit Lead';
  openLeadModal();
  // Toggle field visibility based on job type
  if(_nbdReg && typeof _nbdReg.toggleInsuranceFields === 'function') setTimeout(_nbdReg.toggleInsuranceFields, 50);
}

// Delete lead — soft delete with confirm modal
let _pendingDeleteId = null;

// Who may soft-delete / restore a lead (2026-11-14, Jo: managers do not
// delete leads): the client mirror of firestore.rules softDeleteWriteOk() —
// a platform admin, a company_admin of the lead's tenant, or the lead's own
// owner unless a viewer or a manager (firestore.rules ownerSideDeleter; the
// hard delete has the same writers). ONE predicate for Delete, bulk Delete, the Deleted bin's
// buttons, Restore and the card menu (window.nbdMayDeleteLead). It never
// fails open: 'loading' while the claims are unset, 'unknown' for an id it
// can't find (in window._leads or the bin it last drew). Lives here, not in
// role-gate.js, because role-gate boots on customer.html too, whose shipped
// boot budget has no room left.
const NO_LEAD_DELETE = 'Only the lead’s owner or a company admin can delete or restore this lead.';
const LEAD_ROLE_LOADING = 'Still loading your account. Try again in a moment.';
let _binLeads = {};
function _leadDeletePerm(idOrLead) {
  const c = window._userClaims;
  if (!c) return 'loading';
  const lead = (idOrLead && typeof idOrLead === 'object') ? idOrLead
    : ((window._leads||[]).find(l => l && l.id === idOrLead) || _binLeads[idOrLead]);
  if (!lead) return 'unknown';
  const uid = window._user && window._user.uid;
  // Jo (2026-11-14): a manager deletes no lead, not even one they own.
  return c.role !== 'viewer' && c.role !== 'manager' && (c.role === 'admin'
    || (c.role === 'company_admin' && !!c.companyId && lead.companyId === c.companyId)
    || (!!uid && lead.userId === uid)) ? 'yes' : 'no';
}
function _mayDeleteLead(idOrLead) { return _leadDeletePerm(idOrLead) === 'yes'; }
// One lead: refuse a clear no, or while the claims load. An uncached lead is
// one write the rules decide, and a refusal is toasted, so it may go ahead.
function _deleteRefusal(id) {
  const p = _leadDeletePerm(id);
  return p === 'no' ? NO_LEAD_DELETE : p === 'loading' ? LEAD_ROLE_LOADING : '';
}

function deleteLead(id) {
  const why = _deleteRefusal(id);
  if (why) { showToast(why, 'error'); return; }
  const lead = (window._leads||[]).find(l=>l.id===id);
  const name = lead ? (((lead.firstName||'')+' '+(lead.lastName||'')).trim() || lead.address || 'This Lead') : 'This Lead';
  showDeleteConfirm(id, name);
}

function showDeleteConfirm(id, name) {
  _pendingDeleteId = id;
  const nameEl = document.getElementById('delConfirmName');
  const overlay = document.getElementById('delConfirmOverlay');
  if (nameEl) nameEl.textContent = name;
  if (overlay) overlay.classList.add('open');
  // Keyboard contract (CRM audit 2026-11-06, PL-F17): focus moves into the
  // dialog, Escape = Cancel, hotkeys stay off behind it, focus returns to the
  // board after. The helper un-attaches itself when .open is removed.
  if (overlay && window.nbdOverlay && typeof window.nbdOverlay.attach === 'function') {
    window.nbdOverlay.attach(overlay, {
      label: 'Move lead to Deleted?',
      close: cancelDeleteConfirm,
      isOpen: (el) => el.isConnected && el.classList.contains('open'),
    });
  }
}

function cancelDeleteConfirm() {
  _pendingDeleteId = null;
  const overlay = document.getElementById('delConfirmOverlay');
  if (overlay) overlay.classList.remove('open');
}

async function confirmDeleteLead() {
  if(!_pendingDeleteId) return;
  const id = _pendingDeleteId;
  const overlay = document.getElementById('delConfirmOverlay');
  if (overlay) overlay.classList.remove('open');
  _pendingDeleteId = null;
  const why = _deleteRefusal(id);
  if (why) { showToast(why, 'error'); return; }
  try {
    // _deleteLead resolves true only when the soft-delete write landed. Check
    // === true, not truthiness of "it resolved": an older callee resolved
    // undefined after swallowing a denied write, and this toasted success for
    // a lead that never left the board (e.g. a viewer, whom the leads update
    // rule refuses). The card is untouched on failure — _deleteLead only
    // drops it from window._leads after the write succeeds.
    const ok = await window.__NBD_CALL_REGISTRY._deleteLead(id);
    if (ok !== true) {
      showToast('Could not delete this lead — your role may not allow it. It was not moved to the Deleted bin.', 'error');
      return;
    }
    showToast('Lead moved to Deleted bin');
    refreshTrashBadge();
  } catch(e) { showToast('Delete failed','error'); }
}

// ── ARCHIVE (2026-11-14) ─────────────────────
// Jo: managers no longer delete leads, so they archive them. archived /
// archivedAt / archivedBy on the lead (firestore.rules archiveWriteOk checks
// the shape). The loader keeps archived leads out of window._leads (board,
// map, search) and in window._archivedLeads, which the Archived drawer lists
// with Un-archive. Who: the lead update rule's writers — the owner unless a
// viewer, a manager / company_admin of the lead's company, a platform admin.
const NO_LEAD_ARCHIVE = 'Only the lead’s owner, a manager or a company admin can archive this lead.';
function _leadArchivePerm(idOrLead) {
  const c = window._userClaims;
  if (!c) return 'loading';
  const find = (arr) => (arr || []).find(l => l && l.id === idOrLead);
  const lead = (idOrLead && typeof idOrLead === 'object') ? idOrLead
    : (find(window._leads) || find(window._archivedLeads));
  if (!lead) return 'unknown';
  const uid = window._user && window._user.uid;
  if (c.role === 'viewer') return 'no';
  return c.role === 'admin'
    || (!!uid && lead.userId === uid)
    || ((c.role === 'company_admin' || c.role === 'manager') && !!c.companyId && lead.companyId === c.companyId)
    ? 'yes' : 'no';
}
async function _writeArchive(id, archived) {
  const p = _leadArchivePerm(id);
  if (p === 'no' || p === 'loading') { showToast(p === 'no' ? NO_LEAD_ARCHIVE : LEAD_ROLE_LOADING, 'error'); return false; }
  const uid = window._user && window._user.uid;
  const patch = archived
    ? { archived: true, archivedAt: window.serverTimestamp(), archivedBy: uid }
    : { archived: false, archivedAt: null, archivedBy: null };
  patch.updatedAt = window.serverTimestamp();
  try { await window.updateDoc(window.doc(window.db, 'leads', id), patch); }
  catch (e) {
    console.error('archive write:', e && e.code, e);
    showToast('Could not ' + (archived ? 'archive' : 'un-archive') + ' this lead. Your role may not allow it.', 'error');
    return false;
  }
  try { await window._loadLeads(); } catch (e) { console.warn('archive reload:', e); }
  return true;
}
async function archiveLead(id) {
  const ok = await _writeArchive(id, true);
  if (ok) showToast('Lead archived. Find it under Archived leads.');
  return ok;
}
async function unarchiveLead(id) {
  const ok = await _writeArchive(id, false);
  if (ok) { showToast('Lead un-archived'); renderArchivedDrawer(); }
  return ok;
}
function renderArchivedDrawer() {
  const body = document.getElementById('archivedDrawerBody');
  if (!body) return;
  const list = window._archivedLeads;
  // undefined = the leads have not loaded yet: never "No archived leads".
  if (!Array.isArray(list)) {
    body.innerHTML = '<div class="deleted-empty">Loading...</div>';
    // Never "Loading..." for good (Jo's live test, 2026-12-10): after 10 s of it, say so and offer a retry.
    clearTimeout(body._t);
    body._t = setTimeout(() => {
      if (!/Loading/.test(body.innerHTML)) return;
      body.innerHTML = '<div class="empty" role="alert"><div class="empty-title">Could not load archived leads</div><div class="empty-sub">Check your connection and try again. Nothing was changed.</div><button type="button" class="dc-restore">Try again</button></div>';
      body.querySelector('button').addEventListener('click', () => { renderArchivedDrawer(); if (window.loadLeads) window.loadLeads(); });
    }, 10000);
    return;
  }
  if (!list.length) {
    body.innerHTML = '<div class="empty"><div class="empty-title">No archived leads</div><div class="empty-sub">Archive a lead from its card menu to put it away without deleting it.</div></div>';
    return;
  }
  // Every field escaped; the button uses data-* plus a listener (strict CSP).
  body.innerHTML = list.map(l => {
    const name = escHtml(((l.firstName||'')+' '+(l.lastName||'')).trim() || l.address || 'Lead');
    const addr = escHtml((l.address||'').split(',').slice(0,2).join(','));
    const when = escHtml(l.archivedAt?.toDate ? l.archivedAt.toDate().toLocaleDateString() : 'Recently');
    // Who archived it: the roster name (team-names.js), else "a teammate".
    const T = window.NBDTeamNames;
    const by = l.archivedBy ? ' by ' + escHtml((T && T.nameFor(l.archivedBy)) || 'a teammate') : '';
    const safeId = escHtml(l.id);
    const btn = _leadArchivePerm(l) === 'yes'
      ? `<div class="deleted-card-btns"><button type="button" class="dc-restore nbd-ar-unarchive" data-id="${safeId}">Un-archive</button></div>` : '';
    return `<div class="deleted-card" id="ar-${safeId}">
      <div class="deleted-card-name">${name}</div>
      <div class="deleted-card-addr">${addr}</div>
      <div class="deleted-card-meta">Archived ${when}${by}</div>
      ${btn}
    </div>`;
  }).join('');
  body.querySelectorAll('.nbd-ar-unarchive').forEach(b => {
    b.addEventListener('click', () => unarchiveLead(b.dataset.id));
  });
}
function openArchivedDrawer() {
  const d = document.getElementById('archivedDrawer');
  if (!d) return;
  d.classList.add('open');
  renderArchivedDrawer();
}
function closeArchivedDrawer() {
  const d = document.getElementById('archivedDrawer');
  if (d) d.classList.remove('open');
}
// The archived list comes with the leads: redraw an open drawer when they land.
function _rerenderArchivedIfOpen(e) {
  const src = e && e.detail && e.detail.source;
  if (src && src !== 'leads') return;
  const d = document.getElementById('archivedDrawer');
  if (d && d.classList.contains('open')) renderArchivedDrawer();
}
window.addEventListener('nbd:data-refreshed', _rerenderArchivedIfOpen);

// ── DELETED LEADS DRAWER ─────────────────────
// The claims land just before the first leads load (nbd:data-refreshed,
// source 'leads'): an open bin drawn before that showed no buttons, so draw it
// again then.
function _rerenderBinIfOpen(e) {
  const src = e && e.detail && e.detail.source;
  if (src && src !== 'leads') return;
  const d = document.getElementById('deletedDrawer');
  if (d && d.classList.contains('open')) return renderDeletedDrawer();
}
window.addEventListener('nbd:data-refreshed', _rerenderBinIfOpen);

async function openDeletedDrawer() {
  const drawer = document.getElementById('deletedDrawer');
  if (!drawer) return;
  drawer.classList.add('open');
  await renderDeletedDrawer();
}
function closeDeletedDrawer() {
  const drawer = document.getElementById('deletedDrawer');
  if (drawer) drawer.classList.remove('open');
}

async function renderDeletedDrawer() {
  const body = document.getElementById('deletedDrawerBody');
  if (!body) return; // drawer not in DOM
  body.innerHTML = '<div class="deleted-empty">Loading...</div>';
  // Never "Loading..." for good (Jo's live test, 2026-12-10): a read that hangs, a registry that is not up yet, or no sign-in
  // after 10 s ends in the same message as a failed read, with a retry.
  const fail = () => {
    body.innerHTML = '<div class="empty" role="alert"><div class="empty-title">Could not load deleted leads</div><div class="empty-sub">Check your connection and open the bin again. Nothing was deleted.</div><button type="button" class="dc-restore">Try again</button></div>';
    if (body.querySelector) body.querySelector('button').addEventListener('click', renderDeletedDrawer);
  };
  if (typeof setTimeout === 'function') setTimeout(() => { if (/Loading/.test(body.innerHTML)) fail(); }, 10000);
  let deleted;
  try { deleted = await window.__NBD_CALL_REGISTRY._loadDeletedLeads(); } catch (e) { deleted = null; }
  // undefined = not signed in yet: keep "Loading..." (steward review of #2949); the timer above ends it after 10 s.
  if (deleted === undefined) return;
  // Restore looks the lead up here: binned leads are not in window._leads.
  _binLeads = {};
  (deleted || []).forEach(l => { if (l && l.id) _binLeads[l.id] = l; });
  // null = the read failed (PL-F13): never "All Clear" for a bin we couldn't read.
  if (deleted === null) { fail(); return; }
  if(!deleted.length) {
    body.innerHTML = '<div class="empty"><div class="empty-icon">✓</div><div class="empty-title">All Clear</div><div class="empty-sub">No deleted leads in the trash.</div></div>';
    return;
  }
  // Every deleted-lead field is escaped via escHtml before interpolation,
  // and the action buttons use data-* + event delegation so an attacker-
  // controlled lead name/address can never break out of an attribute.
  body.innerHTML = deleted.map(l => {
    const rawName = ((l.firstName||'')+' '+(l.lastName||'')).trim() || l.address || 'Lead';
    const name = escHtml(rawName);
    const addr = escHtml((l.address||'').split(',').slice(0,2).join(','));
    const deletedDate = escHtml(l.deletedAt?.toDate ? l.deletedAt.toDate().toLocaleDateString() : 'Recently');
    const val = l.jobValue ? ' · $'+parseFloat(l.jobValue).toLocaleString() : '';
    const stage = escHtml((typeof window.stageLabel === 'function' && l.stage && window.stageLabel(l.stage)) || l.stage || 'New');
    const safeId = escHtml(l.id);
    // Offer only what firestore.rules allows on THIS lead (the bin now shows
    // teammates' deletes to company readers; steward review of #2949). Remove
    // (the delete rule) and Restore (softDeleteWriteOk, 2026-11-14) have the
    // same writers, so both use the guard's own predicate: nothing while the
    // claims load (the bin is drawn again when they land: _rerenderBinIfOpen).
    const canRemove = _mayDeleteLead(l);
    const canRestore = canRemove;
    const _btns = (canRestore ? `<button type="button" class="dc-restore nbd-dc-restore" data-id="${safeId}">Restore</button>` : '')
      + (canRemove ? `<button type="button" class="dc-perm nbd-dc-perm" data-id="${safeId}" data-name="${name}">Remove</button>` : '');
    return `<div class="deleted-card" id="dc-${safeId}">
      <div class="deleted-card-name">${name}</div>
      <div class="deleted-card-addr">${addr}</div>
      <div class="deleted-card-meta">Stage: ${stage}${val} · Deleted ${deletedDate}</div>
      ${_btns ? `<div class="deleted-card-btns">${_btns}</div>` : ''}
    </div>`;
  }).join('');
  // Wire delegated listeners.
  body.querySelectorAll('.nbd-dc-restore').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof restoreDeletedLead === 'function') restoreDeletedLead(btn.dataset.id);
    });
  });
  body.querySelectorAll('.nbd-dc-perm').forEach(btn => {
    btn.addEventListener('click', () => {
      if (typeof permanentDeleteLead === 'function') permanentDeleteLead(btn.dataset.id, btn.dataset.name || '');
    });
  });
}

// _restoreLead resolves true only when the un-delete write landed. On anything
// else the lead is still deleted on the server: un-dim its trash card so the
// restore can be retried, say it failed, and leave the board and the badge
// alone — never "Lead restored" for a lead that is still in the Deleted bin.
async function restoreDeletedLead(id) {
  // The same guard as Delete: the button is not drawn for a refusal, but the
  // function is reachable without it.
  const why = _deleteRefusal(id);
  if (why) { showToast(why, 'error'); return; }
  const card = document.getElementById('dc-'+id);
  if(card) { card.style.opacity='0.4'; card.style.pointerEvents='none'; }
  let ok = false;
  try { ok = await window._restoreLead(id); } catch (e) { ok = false; }
  if (ok !== true) {
    if(card) { card.style.opacity=''; card.style.pointerEvents=''; }
    showToast('Could not restore this lead — your role may not allow it. It is still in the Deleted bin.', 'error');
    return;
  }
  // The write landed: reload the board from the server, so the restored lead
  // shows exactly as the server now holds it.
  try { await window._loadLeads(); } catch (e) { console.warn('restore reload:', e); }
  showToast('Lead restored');
  refreshTrashBadge();
  await renderDeletedDrawer();
}

async function permanentDeleteLead(id, name) {
  const _ask = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
  if (!(await _ask(`Permanently delete "${name}"? This CANNOT be undone.`))) return;
  const card = document.getElementById('dc-'+id);
  if(card) { card.style.opacity='0.4'; card.style.pointerEvents='none'; }
  // _permanentDeleteLead resolves true only when deleteDoc succeeded. On
  // anything else the lead is still in the trash: un-dim its card so it can
  // be retried, and say it failed — never "Permanently deleted" for a
  // homeowner record that still exists.
  let ok = false;
  try { ok = await window._permanentDeleteLead(id); } catch (e) { ok = false; }
  if (ok !== true) {
    if(card) { card.style.opacity=''; card.style.pointerEvents=''; }
    // A string is _permanentDeleteLead saying why it kept the lead (J-052).
    showToast(typeof ok === 'string' ? ok : 'Could not permanently delete this lead — your role may not allow it. It is still in the Deleted bin.', 'error');
    return;
  }
  showToast('Permanently deleted');
  refreshTrashBadge();
  await renderDeletedDrawer();
}

async function refreshTrashBadge() {
  try {
    const deleted = await window.__NBD_CALL_REGISTRY._loadDeletedLeads();
    if (!Array.isArray(deleted)) return; // read failed: leave the badge as it was
    const badge = document.getElementById('trashCountBadge');
    if(badge) {
      badge.textContent = deleted.length || '';
      badge.style.display = deleted.length ? 'flex' : 'none';
    }
  } catch(e) { console.warn('refreshTrashBadge:', e.message); }
}

// ─── Prospects toggle (April 2026) ───
// Flips the 'nbd_crm_show_prospects' localStorage flag and re-renders
// the kanban. When ON, raw unqualified knocks that auto-created leads
// with isProspect:true show up alongside real customers. When OFF
// (default), they're hidden to keep the kanban clean.
window.toggleProspectsView = function() {
  const current = localStorage.getItem('nbd_crm_show_prospects') === '1';
  if (current) {
    localStorage.removeItem('nbd_crm_show_prospects');
    if (typeof window.showToast === 'function') window.showToast('Prospects hidden', 'info');
  } else {
    localStorage.setItem('nbd_crm_show_prospects', '1');
    if (typeof window.showToast === 'function') window.showToast('Prospects visible', 'info');
  }
  renderLeads(window._leads, window._filteredLeads);
};

// ─── Promote a prospect to a full customer ───
// Strips the isProspect flag + bumps stage from 'prospect' to 'new'
// if that's the current stage. Called from the lead detail modal's
// "Promote to Customer" button (added in a separate edit) or
// programmatically after a photo is uploaded / phone is captured.
window.promoteProspect = async function(leadId) {
  if (!leadId) return;
  const lead = (window._leads || []).find(l => l.id === leadId);
  if (!lead) { if (typeof window.showToast === 'function') window.showToast('Lead not found', 'error'); return; }
  if (!lead.isProspect) { if (typeof window.showToast === 'function') window.showToast('Already a full customer', 'info'); return; }
  try {
    const leadRef = window.doc(window.db, 'leads', leadId);
    const patch = { isProspect: false, promotedAt: window.serverTimestamp(), updatedAt: window.serverTimestamp() };
    // If the lead is still sitting in 'prospect' pseudo-stage, bump
    // it to 'new' so the kanban has a real home for it.
    if ((lead.stage || '').toLowerCase() === 'prospect') patch.stage = 'new';
    await window.updateDoc(leadRef, patch);
    lead.isProspect = false;
    if (patch.stage) lead.stage = patch.stage;
    renderLeads(window._leads, window._filteredLeads);
    if (typeof window.showToast === 'function') window.showToast('✓ Promoted to customer', 'success');
  } catch (e) {
    console.error('promoteProspect failed:', e);
    if (typeof window.showToast === 'function') window.showToast('Failed to promote: ' + e.message, 'error');
  }
};
// ── Booking SMS from Kanban Card ─────────────────────
// ── Rep booking URL helper ─────────────────────
// Returns the Cal.com URL for the signed-in rep. Priority:
//   1. window._currentRep.calcomUsername (hydrated from users/{uid}
//      on auth state change — authoritative).
//   2. localStorage 'nbd_cal_settings' (legacy cache from older
//      versions of the app; kept so reps who haven't re-saved
//      still get a link).
//   3. Default nobigdeal/roof-inspection (Joe's pooled link).
// Usage:
//   const url = window._repBookingUrl();
// Exposed so any other surface (customer portal, email templates,
// notifications) can reuse the same resolution logic instead of
// re-implementing it.
window._repBookingUrl = function () {
  const rep = window._currentRep || {};
  const username = (rep.calcomUsername || '').trim();
  if (username) {
    const slug = (rep.calcomEventSlug || 'roof-inspection').trim();
    return 'https://cal.com/' + encodeURIComponent(username) + '/' + encodeURIComponent(slug);
  }
  // Legacy fallback
  try {
    const legacy = JSON.parse(localStorage.getItem('nbd_cal_settings') || '{}');
    if (legacy.username) {
      const slug = legacy.eventSlug || 'roof-inspection';
      return 'https://cal.com/' + encodeURIComponent(legacy.username) + '/' + encodeURIComponent(slug);
    }
  } catch (e) {}
  // House account — for the NBD tenant ONLY. Returning it unconditionally
  // meant a contractor who never configured Cal.com texted his homeowner a
  // link to the platform owner's calendar, and every booking landed there.
  // A tenant with nothing configured gets '' so callers can decline to send;
  // see the !url guards in dashboard-ui.js shareCalViaSMS / shareCalViaEmail.
  try {
    const _b = (typeof window._brand === 'function') ? ((window._msgBrand || window._brand)() || null) : null;
    const _isNbd = !_b || (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
    if (!_isNbd) return '';
  } catch (e) { /* fall through to the house account */ }
  return 'https://cal.com/nobigdeal/roof-inspection';
};

// R6-3-2 (2026-10-07): the server's "ok to text?" (phone-share.js checkText →
// phoneTextAction: STOP register, Do Not Text list, consent, texting switch,
// 8am–9pm homeowner time) before Messages opens with a text written in. A
// "no" — or a check that can't run — is shown to the rep with the reason, and
// nothing opens. → Promise<boolean>.
async function _okToTextFromPhone(leadId, phone) {
  const PS = window.NBDPhoneShare;
  let chk = null;
  try {
    chk = (PS && typeof PS.checkText === 'function') ? await PS.checkText({ phone, leadId }) : null;
  } catch (_) { chk = null; }
  if (chk && chk.ok === true) return true;
  if (typeof showToast === 'function') {
    showToast((chk && chk.reason) || 'Couldn’t check whether this customer can be texted — nothing was sent. Reload and try again.', 'error');
  }
  return false;
}

window.sendBookingSMS = async function(leadId, phone, firstName) {
  const bookingUrl = window._repBookingUrl();
  // _repBookingUrl now returns '' for a tenant with no calendar configured
  // (it used to hand back the platform owner's). Sending "Pick a time here: "
  // with nothing after it is worse than not sending — tell the rep what to fix.
  if (!bookingUrl) {
    if (typeof showToast === 'function') {
      showToast('Set up your booking link first — Schedule → Your Booking Link', 'error');
    }
    return;
  }
  const cleanPhone = (phone || '').replace(/\D/g, '');
  // M1 brand parity (customer-bootstrap.module.js pattern): NBD keeps
  // 'Joe with No Big Deal Home Solutions'; a non-NBD tenant uses its own smsSignOff
  // (or its legalName if unset) — never NBD's name in another company's SMS.
  const _b = (window._brand && (window._msgBrand || window._brand)()) || {};
  const signOff = _b.smsSignOff || (((!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions') ? 'Joe with No Big Deal Home Solutions' : _b.legalName);
  const body = encodeURIComponent(`Hey${firstName ? ' ' + firstName : ''}${signOff ? ', this is ' + signOff : ''}! I'd love to set up a ${window._isNbdPlatformTenant && window._isNbdPlatformTenant() === true ? 'Free Roof Check' : 'free roof inspection'} at your convenience. Pick a time that works for you here: ${bookingUrl}`);
  if (!(await _okToTextFromPhone(leadId, phone))) return;
  window.open(`sms:${cleanPhone}?&body=${body}`, '_self');
};

// ── Follow-Up SMS Reminder ─────────────────────
// Quick SMS from notification or follow-up alert
window.sendFollowUpSMS = async function(leadId) {
  const lead = (window._leads || []).find(l => l.id === leadId);
  if (!lead || !lead.phone) {
    if (typeof showToast === 'function') showToast('No phone number on file for this lead', 'error');
    return;
  }
  const firstName = lead.firstName || lead.fname || '';
  const cleanPhone = lead.phone.replace(/\D/g, '');
  const bookingUrl = window._repBookingUrl();
  // Sign-off resolves per tenant — this hardcoded "Joe from No Big Deal Home
  // Solutions", so a contractor's follow-up introduced him as the platform
  // owner. Same resolution sendBookingSMS directly above already does.
  const _b = (window._brand && (window._msgBrand || window._brand)()) || {};
  const _isNbd = (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
  const signOff = _b.smsSignOff || (_isNbd ? 'Joe with No Big Deal Home Solutions' : (_b.legalName || ''));
  // The booking link is optional here (the message stands without it), unlike
  // sendBookingSMS whose entire purpose is the link.
  const bookingLine = bookingUrl ? ` If you'd like to schedule a time to chat: ${bookingUrl}` : '';
  const intro = signOff ? `, this is ${signOff}` : '';
  const body = encodeURIComponent(
    `Hi${firstName ? ' ' + firstName : ''}${intro}. Just following up on your project — wanted to check in and see if you have any questions.${bookingLine}`
  );
  if (!(await _okToTextFromPhone(leadId, lead.phone))) return;
  window.open(`sms:${cleanPhone}?&body=${body}`, '_self');
};


// ─────────────────────────────────────────────────────────────────────
// Globals Tranche 2c-3: deliberate window surface + registry wiring
// ─────────────────────────────────────────────────────────────────────
// (a) These names have LIVE cross-file consumers that resolve OUTSIDE
// the dashboard-ui.js registry — a bare cross-file read, a window[fn]
// dispatch via _NBD_TOGGLE_FNS / _NBD_MODAL_CLOSE_FNS, or a direct
// window.X() call — so they must stay on window. crm.js no longer
// re-exports them (those bare re-exports would ReferenceError now that
// the names are IIFE-scoped); this file owns its window surface.
window.editLead = editLead;                        // crm-pipeline.js:351 (bare), dashboard-actions/bootstrap, kanban-context-menu
window.deleteLead = deleteLead;                    // kanban-context-menu.js:273 (window.deleteLead)
window.nbdMayDeleteLead = _mayDeleteLead;          // kanban-context-menu.js (hides Delete lead)
window.nbdArchiveLead = archiveLead;               // kanban-context-menu.js (Archive lead)
window.nbdMayArchiveLead = (l) => _leadArchivePerm(l) === 'yes';  // …and whether to offer it
window.showDeleteConfirm = showDeleteConfirm;      // maps-overlays.js:358 (bare) — was only a classic auto-global before
window.toggleCardSelection = toggleCardSelection;  // crm-pipeline.js:2007
window.clearBulkSelection = clearBulkSelection;    // lead-snooze.js:773 (direct window.clearBulkSelection()) — stays allowlisted too
window.updateBulkToolbar = updateBulkToolbar;      // internal callers + smoke pin (crm.test.js)
window.restoreCrmSearch = restoreCrmSearch;        // dashboard-bootstrap.module.js:1253,2068
window.refreshTrashBadge = refreshTrashBadge;      // dashboard-bootstrap.module.js:1256
// (toggleProspectsView, promoteProspect, _repBookingUrl, sendBookingSMS,
//  sendFollowUpSMS keep their in-file window.* assignments above.)

// (b) The 12 markup-dispatched handlers register in __NBD_CALL_REGISTRY —
// (closeDeletedDrawer joined 2026-09-02, Tranche 3 dispatch-map slice: its
// only reach is the _NBD_MODAL_CLOSE_FNS entry, registry-first since T3-M,
// so its export above is gone — the conversion the old comment there queued.)
// dashboard-ui.js's _nbdResolveCall checks the registry BEFORE the
// allowlisted-window fallback, so registration IS the security opt-in the
// _NBD_CALL_ALLOWLIST entry used to be. Their allowlist entries are removed
// in dashboard-state.js. (clearBulkSelection is NOT registered — it keeps
// its window re-export above AND its allowlist entry, the same MUST-STAY
// shape as goToMyLocation, because lead-snooze.js calls it as
// window.clearBulkSelection() outside the dispatcher.)
//
// (c) Globals Tranche 3 T3-C (2026-09-18): three names whose cross-file
// consumers now read this registry instead of window, so their window
// exports are gone. exitBulkMode — dashboard-actions.js goTo(). toggleBulkMode
// — lead-snooze.js's post-bulk-snooze exit, plus the #bulkModeBtn
// _NBD_TOGGLE_FNS.bulkMode map entry (resolved registry-first by
// dashboard-ui.js _nbdResolveMapped). scrollToFollowUps — analytics-kpi.js's
// data-ak-action delegate. Every consumer treats a missing entry as a no-op.
window.__NBD_CALL_REGISTRY = window.__NBD_CALL_REGISTRY || Object.create(null);
Object.assign(window.__NBD_CALL_REGISTRY, {
  selectAllVisibleLeads: selectAllVisibleLeads,
  openDeletedDrawer: openDeletedDrawer,
  openArchivedDrawer: openArchivedDrawer,
  closeArchivedDrawer: closeArchivedDrawer,
  closeDeletedDrawer: closeDeletedDrawer,
  confirmDeleteLead: confirmDeleteLead,
  cancelDeleteConfirm: cancelDeleteConfirm,
  bulkSnoozeLeads: bulkSnoozeLeads,
  bulkMoveStage: bulkMoveStage,
  bulkDelete: bulkDelete,
  bulkAssignSource: bulkAssignSource,
  bulkAssignJobType: bulkAssignJobType,
  bulkAssignDamage: bulkAssignDamage,
  bulkAssignCarrier: bulkAssignCarrier,
  exitBulkMode: exitBulkMode,
  toggleBulkMode: toggleBulkMode,
  scrollToFollowUps: scrollToFollowUps
});

})();
