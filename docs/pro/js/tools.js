// ══════════════════════════════════════════════════════════════
// NBD Pro — tools.js
// QM Import, Quick Add, CSV Export, Onboarding
// ══════════════════════════════════════════════════════════════

// ── GAF QuickMeasure import ──
// The reader and its dialog are js/quickmeasure-import.js, loaded on first use.
function openQMImportModal() {
  const fail = () => showToast('Could not open the QuickMeasure import. Try again in a moment.', 'error');
  if (!window.ScriptLoader) return Promise.resolve(fail());
  return window.ScriptLoader.load('js/quickmeasure-import.js?v=1').then(() => (window.NBDQuickMeasure ? window.NBDQuickMeasure.open() : fail()));
}

// ══ QUICK ADD LEAD (mobile field tool) ════════════════════════════════

// Bumped on every open and close. qaUseMyLocation's geolocation callback can
// land up to 12s after the sheet is gone (that is its timeout), and it writes
// the latch unconditionally — so a late fix could silently re-arm coordinates
// the dismiss just cleared. Capture the generation before awaiting GPS and
// drop the result if it no longer matches.
let _qaGpsGen = 0;
function _qaClearGpsLatch() {
  _qaGpsGen++;
  window._pendingPinLatLng = null;
}

function openQuickAddLead() {
  // nbdModal owns Esc/backdrop/focus on dashboard.html; classList fallback on
  // pages without nbd-modal.js (none since the legacy twin retired 2026-09-02).
  //
  // The GPS latch MUST be cleared through onClose, not only in
  // closeQuickAddLead(). nbd-modal's backdrop and Esc handlers call its
  // internal close() directly, and close() only runs a cleanup callback when
  // one was registered at open() — so a dismissal by tap-outside or Esc never
  // reaches closeQuickAddLead at all. Only the two ✕ buttons do. Without this,
  // the "cleared on dismiss" half of the latch fix covers one path in three.
  if (window.nbdModal) {
    window.nbdModal.open('quickAddModal', { onClose: _qaClearGpsLatch });
  }
  else { document.getElementById('quickAddModal').classList.add('open'); }
  document.getElementById('qaAddr').value = '';
  document.getElementById('qaPhone').value = '';
  document.getElementById('qaErr').style.display = 'none';
  // The two selects were missing from this reset, so the previous lead's damage
  // type and source rode along into the next one — a rep working a hail street
  // then taking a referral call filed it as "Door Knock / Roof - Hail". Back to
  // the first option, which is what the markup ships as the default.
  const qaDamage = document.getElementById('qaDamage'); if (qaDamage) qaDamage.selectedIndex = 0;
  const qaSource = document.getElementById('qaSource'); if (qaSource) qaSource.selectedIndex = 0;
  // Job type: blank, or the board's own type on insurance/cash/finance — the
  // same whitelist openLeadModal uses (crm-leads.js). Untyped leads land in
  // "Sort my customers" and off the typed boards (PL-F15, 2026-11-08).
  const qaJobType = document.getElementById('qaJobType');
  if (qaJobType) {
    const view = window._currentViewKey || '';
    qaJobType.value = ['insurance','cash','finance'].includes(view) ? view : '';
  }
  // Start from no coordinates: an abandoned "Use my location" from an earlier
  // Quick-Add would otherwise still be armed and stamp this lead with the old
  // house's location if the address doesn't geocode.
  _qaClearGpsLatch();
  _qaResetGpsBtn();
  setTimeout(() => document.getElementById('qaAddr').focus(), 120);
}
function closeQuickAddLead() {
  // Field resets live in openQuickAddLead, not here — deliberately. This modal
  // is reset on OPEN, so dismissing it loses nothing that a reopen wouldn't
  // clear anyway; don't "fix" it by moving them down here.
  // The GPS latch is the exception: it lives on window, outlives the modal, and
  // _saveLead will happily apply it to whatever lead is created next.
  _qaClearGpsLatch();
  if (window.nbdModal) { window.nbdModal.close('quickAddModal'); }
  else { document.getElementById('quickAddModal').classList.remove('open'); }
}

// "Use my location" — fetch device GPS and reverse-geocode to populate
// the address field. Lets a D2D rep create a lead at the door they're
// standing in front of in two taps (Quick Add → Use my location → Save).
// We still require a final tap so the rep can eyeball the resolved
// address (Nominatim can be off by one house number in dense suburbs).
async function qaUseMyLocation() {
  const btn = document.getElementById('qaGpsBtn');
  const lbl = document.getElementById('qaGpsBtnLabel');
  const errEl = document.getElementById('qaErr');
  const addrInput = document.getElementById('qaAddr');
  if (!('geolocation' in navigator)) {
    if (errEl) { errEl.textContent = 'GPS not available on this device.'; errEl.style.display = 'block'; }
    return;
  }
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  if (lbl) lbl.textContent = 'Locating…';

  // The GPS fix can land up to 12s from here (that is the timeout below), and
  // the sheet can be dismissed or reopened in that window. Without this the
  // late callback re-arms the latch the dismiss just cleared, and writes an
  // address into a form the rep has already moved on from — so the
  // "cleared on dismiss" guarantee would hold only until the radio answered.
  const _gen = _qaGpsGen;
  try {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 30000
      });
    });
    if (_gen !== _qaGpsGen) return; // sheet closed or reopened — drop the fix
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    // Stash for _saveLead so the new lead gets accurate lat/lng even
    // when reverse-geocode produces a slightly-off house number — the
    // _pendingPinLatLng pattern is the same one the map-pin flow uses.
    window._pendingPinLatLng = { lat, lng };

    if (lbl) lbl.textContent = 'Resolving address…';
    const addr = await _qaReverseGeocode(lat, lng);
    if (_gen !== _qaGpsGen) return; // second await, same staleness risk
    if (addr && addrInput) {
      addrInput.value = addr;
      if (lbl) lbl.textContent = '✓ Address set';
    } else {
      // Fall back to lat,lng string so the lead still gets created with
      // useful coordinates even if the geocoder is rate-limited.
      if (addrInput) addrInput.value = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
      if (lbl) lbl.textContent = '✓ Location set (no address)';
    }
    // Reset button after a beat so user knows the action completed and
    // they can retry if needed.
    setTimeout(_qaResetGpsBtn, 1800);
  } catch (e) {
    console.warn('[QuickAdd] GPS lookup failed:', e);
    const msg = (e && e.code === 1) ? 'Location permission denied.'
              : (e && e.code === 3) ? 'Location request timed out.'
              : 'Could not get your location.';
    if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; }
    _qaResetGpsBtn();
  }
}

function _qaResetGpsBtn() {
  const btn = document.getElementById('qaGpsBtn');
  const lbl = document.getElementById('qaGpsBtnLabel');
  if (btn) btn.disabled = false;
  if (lbl) lbl.textContent = 'Use my location';
}

// Lightweight Nominatim reverse-geocode — same provider d2d-tracker
// uses. Inlined here to avoid coupling Quick Add to the d2d module's
// IIFE-scoped helper. Returns a USPS-style string when window.formatMailingAddress
// is loaded, otherwise a basic "num road, city, state" composition.
async function _qaReverseGeocode(lat, lng) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`;
    const resp = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!resp.ok) return '';
    const data = await resp.json();
    if (typeof window.formatMailingAddress === 'function') {
      const formatted = window.formatMailingAddress(data);
      if (formatted) return formatted;
    }
    const a = data && data.address;
    if (a) {
      const num = a.house_number || '';
      const road = a.road || a.street || a.pedestrian || '';
      const city = a.city || a.town || a.village || a.hamlet || '';
      const st = a.state_code || a.state || '';
      return `${num} ${road}${city ? ', ' + city : ''}${st ? ', ' + st : ''}`.trim();
    }
  } catch (_) { /* network/CORS — caller handles fallback */ }
  return '';
}

async function saveQuickLead() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const addr = document.getElementById('qaAddr').value.trim();
  const phone = document.getElementById('qaPhone').value.trim();
  const damage = document.getElementById('qaDamage').value;
  const source = document.getElementById('qaSource').value;
  const errEl = document.getElementById('qaErr');

  if (!addr) {
    errEl.textContent = 'Address is required.';
    errEl.style.display = 'block';
    return;
  }
  errEl.style.display = 'none';

  // The save button moved to data-action="call" data-fn long ago; the old
  // [onclick=...] selector matched nothing and btn.textContent THREW here,
  // killing every quick-add save before the write. Null-guarded so a future
  // markup change degrades to a missing spinner, never a dead save.
  const btn = document.querySelector('#quickAddModal button[data-fn="saveQuickLead"]');
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.textContent = 'Saving...'; btn.disabled = true; }

  try {
    const leadId = await window._saveLead({
      address: addr,
      phone: phone || '',
      damageType: damage,
      source: source,
      stage: 'new',
      firstName: '',
      lastName: '',
      email: '',
      notes: '',
      followUp: '',
      insCarrier: '',
      jobType: document.getElementById('qaJobType')?.value || '',
      jobValue: 0,
      claimStatus: 'No Claim',
      // Tag the source path so usage analytics can see Quick-Add uptake
      // separately from the full-form / D2D-convert flows.
      _createdVia: 'quick-add'
    });

    // Bail quietly if _saveLead short-circuited (over plan limit, dedup
    // declined). It surfaced its own toast already.
    if (!leadId) {
      if (btn) { btn.textContent = orig; btn.disabled = false; }
      return;
    }

    // "Create Everything" — fan-out side-effects so the rep doesn't have
    // to come back later to fill the lead in with structure. Each write
    // is fire-and-forget on failure: the lead doc is the source of truth,
    // and a missing activity row / task isn't worth blocking the save.
    await _qaCreateEverything(leadId, { source, damage });

    showToast('✓ Lead added — initial task scheduled', 'success');
    closeQuickAddLead();
    loadLeads();
  } catch(e) {
    errEl.textContent = 'Save failed. Check connection.';
    errEl.style.display = 'block';
    if (btn) { btn.textContent = orig; btn.disabled = false; }
  }
}

// Fan-out helper: writes the initial activity entry + a 24h follow-up
// task alongside the freshly-created lead. Kept tolerant of any single
// write failing — partial success is better than dropping the lead.
async function _qaCreateEverything(leadId, meta) {
  if (!leadId || !window._db) return;
  const db = window._db;
  const uid = window._user?.uid || null;
  const companyId = window._userClaims?.companyId || uid || null;

  // Initial activity entry — gives the rep a timeline anchor in the
  // lead detail view, and lets analytics distinguish quick-add leads
  // from full-form / D2D-converted ones.
  try {
    if (window.addDoc && window.collection && window.serverTimestamp) {
      await window.addDoc(
        window.collection(db, 'leads', leadId, 'activity'),
        {
          // F-05: client activity must be type-in-allowlist + source:'rep'.
          // Keep the original lead-source string in a non-reserved field.
          type: 'lead_created',
          source: 'rep',
          channel: 'quick-add',
          leadSource: meta?.source || '',
          damageType: meta?.damage || '',
          message: 'Lead created via Quick Add — needs enrichment',
          userId: uid,
          companyId,
          createdAt: window.serverTimestamp()
        }
      );
    }
  } catch (e) { console.warn('[QuickAdd] activity write skipped:', e?.message || e); }

  // 24h follow-up task — the single most-effective behavior in roofing
  // sales is contact within 24h. Auto-creating the task means it shows
  // up on the rep's Today list without them having to remember.
  try {
    if (window.addDoc && window.collection && window.serverTimestamp) {
      // LOCAL calendar date: toISOString() is UTC, so an evening Quick Add
      // landed its "tomorrow" task on the day after.
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const dueDate = tomorrow.getFullYear() + '-'
        + String(tomorrow.getMonth() + 1).padStart(2, '0') + '-'
        + String(tomorrow.getDate()).padStart(2, '0');
      // Task-reader shape {text, title, done, dueDate}: tasks.js / notif-bell
      // render t.text and filter on t.done. This row used to carry only
      // title/body/status, so it sat in Today's Tasks as a blank line and
      // its overdue alert read "undefined" (2026-09-26).
      const label = 'Reach out within 24h';
      await window.addDoc(
        window.collection(db, 'leads', leadId, 'tasks'),
        {
          text: label,
          title: label,
          notes: 'Auto-created on Quick Add — call, text, or knock back.',
          done: false,
          dueDate,
          priority: 'high',
          source: 'quick-add',
          leadId,
          userId: uid,
          companyId,
          createdAt: window.serverTimestamp()
        }
      );
    }
  } catch (e) { console.warn('[QuickAdd] follow-up task skipped:', e?.message || e); }
}

window.openQuickAddLead = openQuickAddLead;
window.closeQuickAddLead = closeQuickAddLead;
window.saveQuickLead = saveQuickLead;
window.qaUseMyLocation = qaUseMyLocation;
// ══ END QUICK ADD ══════════════════════════════════════════════════════

// (warranty certificate functions removed — canonical source is warranty-cert.js)

// ══ LEAD EXPORT CSV ═══════════════════════════════════════════════════════
// The export (VW-F150 formula neutralising, CRM-041 columns) lives in the
// lazy js/leads-csv-export.js, fetched on the first Export CSV tap.
function exportLeadsCSV() {
  const run = () => window.NBDLeadsCsv.exportLeadsCSV();
  if (window.NBDLeadsCsv) return run();
  const SL = window.ScriptLoader;
  const fail = () => showToast('Could not load the export. Try again in a moment.', 'error');
  if (!SL || typeof SL.load !== 'function') return Promise.resolve(fail());
  return SL.load('js/leads-csv-export.js?v=2').then(() => (window.NBDLeadsCsv ? run() : fail()));
}
window.exportLeadsCSV = exportLeadsCSV;

window.openQMImportModal = openQMImportModal;
// ══ END QUICK MEASURE IMPORT ═══════════════════════════════════════════════

// (duplicate openQuickAddLead/closeQuickAddLead/saveQuickLead removed — canonical definition is above)

// (duplicate exportLeadsCSV removed — canonical definition is above)

// (duplicate onboarding flow removed — canonical definition is in dashboard.html)

// Window scope exposures for tools
if (typeof openQMImportModal === 'function') window.openQMImportModal = openQMImportModal;
if (typeof saveQuickLead === 'function') window.saveQuickLead = saveQuickLead;
if (typeof exportLeadsCSV === 'function') window.exportLeadsCSV = exportLeadsCSV;
