
function openEditCustomerModal() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const lead = window._currentLead;
  if (!lead) return;
  document.getElementById('editFirstName').value = lead.firstName || '';
  document.getElementById('editLastName').value = lead.lastName || '';
  document.getElementById('editPhone').value = lead.phone || '';
  // Read-time fallback (J-021, 2026-12-14): a lead whose email sits in another
  // field opens with it filled in; Save writes it to lead.email.
  const _em = window.NBDLeadEmailFallback.resolve(lead);
  document.getElementById('editEmail').value = _em.email;
  if (_em.from && typeof window.showToast === 'function') {
    window.showToast('Email filled in from ' + _em.from + '. Check it, then Save.', 'info');
  }
  document.getElementById('editAddress').value = lead.address || '';
  document.getElementById('editDamageType').value = lead.damageType || lead.serviceType || '';
  document.getElementById('editScope').value = lead.scopeOfWork || '';
  // Extra properties worked under the same job (see the SERVICE LOCATIONS
  // block on generated documents). Legacy leads have no array — render zero
  // rows rather than one empty one, so an untouched modal saves [] and not ['']. 
  renderServiceAddressRows(Array.isArray(lead.serviceAddresses) ? lead.serviceAddresses : []);
  // Job Value is now a type="number" input, so it must be SEEDED with a bare
  // number. Legacy leads hold display strings like "$45,000"; assigning one to
  // a number input makes the browser sanitize .value to '' — the field looks
  // empty, the rep saves an unrelated edit, and parseFloat('')||0 writes
  // jobValue:0 over a live $45,000 deal with no error and no visible cue.
  // Strip on the way IN with the same rule the save path uses on the way out.
  const _rawJv = lead.jobValue != null && lead.jobValue !== '' ? lead.jobValue : lead.estimatedValue;
  const _jv = parseFloat(String(_rawJv == null ? '' : _rawJv).replace(/[^0-9.\-]/g, ''));
  document.getElementById('editJobValue').value = isFinite(_jv) ? _jv : '';
  // Install day + arrival window (2026-09-29). Null-guarded: a cached
  // customer.html from before the field existed has neither.
  const _sd = document.getElementById('editScheduledDate');
  if (_sd) _sd.value = lead.scheduledDate || '';
  if (_sd && window.NBDScheduleWindowUI) window.NBDScheduleWindowUI.fill('edit', lead);
  // Planned week (2026-09-29) — shown only while there is no exact day.
  const _sw = document.getElementById('editScheduledWeek');
  if (_sw) _sw.value = lead.scheduledDate ? '' : (lead.scheduledWeek || '');
  // Pipeline stage + "invoiced outside the CRM" (2026-12-12 live test;
  // customer-stage-invoice.js builds and fills those fields).
  if (window.NBDCustomerStageInvoice) window.NBDCustomerStageInvoice.fill(lead);
  // nbdModal owns visibility + Esc/backdrop close (batch-4 consolidation).
  window.nbdModal.open('editCustomerModal');
  window._editInfoSnapshot = _editInfoValues();
}

// Unsaved edits on Esc (Grok QA 2026-12-20): Esc closed Edit Info and threw
// the edits away without a word. With anything changed since it opened, Esc
// now asks first. Capture phase on document, so this runs before nbdModal's
// own Esc listener and can stop it.
function _editInfoValues() {
  const m = document.getElementById('editCustomerModal');
  if (!m || typeof m.querySelectorAll !== 'function') return '';
  return Array.prototype.map.call(m.querySelectorAll('input, select, textarea'),
    (el) => (el.type === 'checkbox' || el.type === 'radio') ? String(el.checked) : String(el.value == null ? '' : el.value)).join('\u0001');
}
let _editInfoAsking = false;
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  const m = document.getElementById('editCustomerModal');
  if (!m || !m.classList.contains('open')) return;
  if (_editInfoAsking) return; // the confirm is on top: its own Esc answers "Keep editing"
  if (window._editInfoSnapshot == null || _editInfoValues() === window._editInfoSnapshot) return;
  if (!window.nbdModal || typeof window.nbdModal.confirm !== 'function') return;
  e.stopPropagation();
  e.preventDefault();
  _editInfoAsking = true;
  window.nbdModal.confirm({ title: 'Discard unsaved changes?', body: 'Your edits to this customer have not been saved.', okLabel: 'Discard', cancelLabel: 'Keep editing', danger: true })
    .then(function (ok) { _editInfoAsking = false; if (ok) closeEditCustomerModal(); })
    .catch(function () { _editInfoAsking = false; });
}, true);

// The lead's email for Edit Info: lead.email, else another email field on the
// record, else (Thumbtack leads only) the one address written in the notes,
// which carry the customer's own request text. { email, from } where from is
// '' for lead.email and a plain label otherwise. Two addresses: no guess.
window.NBDLeadEmailFallback = {
  resolve: function (lead) {
    const l = lead || {};
    const valid = (v) => {
      const s = (typeof v === 'string' ? v : '').trim();
      return s.length <= 254 && /^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[A-Za-z]{2,}$/.test(s) ? s : '';
    };
    if (valid(l.email)) return { email: valid(l.email), from: '' };
    if (String(l.email || '').trim()) return { email: String(l.email).trim(), from: '' };
    const other = valid(l.customerEmail) || valid(l.homeownerEmail)
      || valid(l.contact && l.contact.email) || valid(l.customer && l.customer.email);
    if (other) return { email: other, from: 'another email field on this lead' };
    const tt = /thumbtack/i.test(String(l.source || '')) || l.publicLeadCollection === 'thumbtack_leads';
    if (tt && typeof l.notes === 'string') {
      const found = new Set();
      (l.notes.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).forEach((m) => {
        const e = valid(m.replace(/\.+$/, ''));
        if (e) found.add(e.toLowerCase());
      });
      if (found.size === 1) return { email: [...found][0], from: 'the Thumbtack request' };
    }
    return { email: '', from: '' };
  }
};

function closeEditCustomerModal() {
  window.nbdModal.close('editCustomerModal');
}

// ── ADDITIONAL SERVICE LOCATIONS ────────────────────────────────────
// A job can span several properties (one customer: two buildings on
// one invoice). `address` remains the primary/billing
// address; these are extras. Values are read back off the DOM at save
// time rather than mirrored into JS state, so there is one source of
// truth and no keystroke syncing to drift.

function _svcAddrRowHTML(value, idx) {
  var esc = window.nbdEsc || function (v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  return '<div class="svc-addr-row" style="display:flex;gap:6px;margin-bottom:6px;">' +
    '<input type="text" class="svc-addr-input" aria-label="Additional service address ' + (idx + 1) + '"' +
    ' value="' + esc(value) + '"' +
    ' placeholder="102 Kentucky Ave, Cincinnati, OH 45223"' +
    ' style="flex:1;padding:10px 12px;background:var(--s);border:1px solid var(--br);border-radius:8px;color:var(--t);font-size:14px;box-sizing:border-box;" />' +
    '<button type="button" data-action="removeServiceAddressRow" data-arg="' + idx + '"' +
    ' aria-label="Remove this service address" title="Remove"' +
    ' class="btn" style="padding:0 12px;font-size:16px;line-height:1;">&times;</button>' +
    '</div>';
}

function _readServiceAddressRows() {
  var host = document.getElementById('editServiceAddresses');
  if (!host) return [];
  return Array.prototype.map.call(
    host.querySelectorAll('.svc-addr-input'),
    function (el) { return String(el.value || '').trim(); }
  );
}

function renderServiceAddressRows(values) {
  var host = document.getElementById('editServiceAddresses');
  if (!host) return;
  var list = Array.isArray(values) ? values : [];
  host.innerHTML = list.map(_svcAddrRowHTML).join('');
}

function addServiceAddressRow() {
  // Keep what's already typed, then append a blank row.
  renderServiceAddressRows(_readServiceAddressRows().concat(['']));
  var host = document.getElementById('editServiceAddresses');
  var inputs = host ? host.querySelectorAll('.svc-addr-input') : [];
  if (inputs.length) inputs[inputs.length - 1].focus();
}

function removeServiceAddressRow(idx) {
  var i = parseInt(idx, 10);
  var vals = _readServiceAddressRows();
  if (!isFinite(i) || i < 0 || i >= vals.length) return;
  vals.splice(i, 1);
  renderServiceAddressRows(vals);
}

// data-action dispatch resolves these off window.
window.renderServiceAddressRows = renderServiceAddressRows;
window.addServiceAddressRow = addServiceAddressRow;
window.removeServiceAddressRow = removeServiceAddressRow;

async function saveCustomerEdits() {
  // 2026-09-25: a viewer is read-only (Jo's decision B; role-gate.js).
  if (window.NBDRole && !window.NBDRole.guard()) return;
  const btn = document.getElementById('saveEditBtn');
  btn.disabled = true;
  btn.textContent = 'SAVING...';
  try {
    const updates = {
      firstName: document.getElementById('editFirstName').value.trim(),
      lastName: document.getElementById('editLastName').value.trim(),
      phone: document.getElementById('editPhone').value.trim(),
      email: document.getElementById('editEmail').value.trim(),
      address: document.getElementById('editAddress').value.trim(),
      // Blank rows are dropped so an untouched modal never writes ['']; the
      // field is always an array so downstream .map/.length are safe without
      // a guard on every consumer.
      serviceAddresses: _readServiceAddressRows().filter(function (a) { return a; }),
      damageType: document.getElementById('editDamageType').value.trim(),
      scopeOfWork: document.getElementById('editScope').value.trim(),
      // Coerce to a NUMBER before writing. Every downstream consumer
      // (kanban column totals, dashboard KPI tiles, leaderboard, the profit
      // panel) does Number(lead.jobValue) — a rep typing "$45,000" stored
      // the raw string, which reads back NaN and silently under-counts as
      // $0. Mirrors the canonical writer in crm-leads.js:243 (saveLead);
      // the strip is needed because a type="number" input still hands back
      // a string and existing leads already hold "$45,000"-shaped values.
      jobValue: parseFloat(String(document.getElementById('editJobValue').value).replace(/[^0-9.\-]/g, '')) || 0,
      updatedAt: new Date()
    };
    // Same rules as the pipeline lead editor (crm-leads.js saveLead). This
    // form saved phone "123", email "bad" and a NEGATIVE job value (which
    // subtracts from every pipeline total) without a word.
    const _bad = (msg, id) => {
      if (typeof showToast === 'function') showToast(msg, 'error');
      const el = document.getElementById(id); if (el) { try { el.focus(); } catch (_) {} }
      btn.disabled = false; btn.textContent = 'SAVE CHANGES';
    };
    if (updates.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email)) { _bad('Email looks invalid (e.g. name@example.com).', 'editEmail'); return; }
    if (updates.phone) {
      const _d = updates.phone.replace(/\D/g, '');
      if (_d.length < 10 || _d.length > 15) { _bad('Phone needs at least 10 digits.', 'editPhone'); return; }
    }
    if (updates.jobValue < 0) { _bad('Job value can’t be negative.', 'editJobValue'); return; }
    // Stage + outside invoice (customer-stage-invoice.js). The invoice rides
    // this save; a changed stage moves AFTER it, through progressStage, so it
    // gets the same gate, confirm and Undo as every other stage move.
    const _si = window.NBDCustomerStageInvoice ? window.NBDCustomerStageInvoice.read(window._currentLead) : {};
    if (_si.error) { _bad(_si.error, _si.focus); return; }
    if ('externalInvoice' in _si) updates.externalInvoice = _si.externalInvoice;
    // Install day + arrival window (2026-09-29). Written only when the field
    // is on the page — an older cached modal has no date input, and writing
    // '' from a missing one would wipe a date set on the dashboard.
    const _sdEl = document.getElementById('editScheduledDate');
    if (_sdEl) {
      const _winUI = window.NBDScheduleWindowUI;
      const _winErr = _winUI ? _winUI.validate('edit') : null;
      if (_winErr) { _bad(_winErr, 'editSchedStart'); return; }
      updates.scheduledDate = String(_sdEl.value || '').trim();
      if (_winUI) Object.assign(updates, _winUI.read('edit'));
      // A real day replaces the week plan; with no day, a picked week is kept
      // as its Monday (the same rule as Schedule → Plan Jobs).
      const _swEl = document.getElementById('editScheduledWeek');
      const _W = window.NBDScheduleWindow;
      if (updates.scheduledDate) updates.scheduledWeek = null;
      else if (_swEl) updates.scheduledWeek = (_swEl.value && _W && _W.mondayOf(_swEl.value)) || null;
      // The sub on the job has to be insured to its last day (2026-12-31, production.js dateRefusal).
      const _PR = window.NBDProduction;
      const _no = _PR && typeof _PR.dateRefusal === 'function' ? await _PR.dateRefusal(window._currentLead || window._leadDoc, {
        scheduledDate: updates.scheduledDate, scheduledEndDate: updates.scheduledEndDate, scheduledWeek: updates.scheduledWeek }) : '';
      if (_no) { _bad(_no, 'editScheduledDate'); return; }
    }
    // Refresh the normalized inbound-SMS match key alongside phone —
    // incomingSMS queries leads by phoneDigits; writing phone without it
    // leaves the OLD number's key on the lead, so texts from the corrected
    // number stop matching. Keep identical to functions/phone-utils.js.
    updates.phoneDigits = String(updates.phone || '').replace(/\D/g, '').replace(/^1/, '').slice(-10);
    // With no signal the save is in Firestore's on-phone queue: waiting for the server would never end.
    const _write = window.updateDoc(window.doc(window.db, 'leads', window._customerId), updates);
    if (window.NBDOfflineSync && typeof window.NBDOfflineSync.settle === 'function') await window.NBDOfflineSync.settle(_write);
    else await _write;
    // Update display
    document.getElementById('customerName').textContent = ((updates.firstName + ' ' + updates.lastName).trim()) || 'Unknown';
    var _extra = (updates.serviceAddresses || []).length;
    document.getElementById('customerAddress').textContent =
      (updates.address || '—') + (_extra ? '  (+' + _extra + ' more ' + (_extra === 1 ? 'property' : 'properties') + ')' : '');
    document.getElementById('customerPhone').textContent = updates.phone || '—';
    document.getElementById('customerEmail').textContent = updates.email || '—';
    repointPhoneLinks((window._currentLead || window._leadDoc || {}).phone, updates.phone);
    const callLink = document.getElementById('callLink');
    if (callLink) callLink.href = 'tel:' + updates.phone.replace(/\D/g, '');
    const emailLink = document.getElementById('emailLink');
    if (emailLink) emailLink.href = 'mailto:' + updates.email;
    // NEW-D17: refresh the header value cells live (mirrors loadCustomerData
    // lines ~3449-3451) so the Job Value / Damage Type don't stay stale until
    // a full reload.
    const _jvCell = document.getElementById('infoJobValue');
    if (_jvCell && ('jobValue' in updates)) _jvCell.textContent = updates.jobValue ? `$${parseFloat(updates.jobValue).toLocaleString()}` : '—';
    const _dtCell = document.getElementById('infoDamageType');
    if (_dtCell && ('damageType' in updates)) _dtCell.textContent = updates.damageType || '—';
    // Update local state — BOTH copies. Several modules replace
    // window._currentLead with a copy (portal-link helpers, documents,
    // snooze), after which window._leadDoc — what the document generator and
    // pre-flight read — kept the OLD name / address / phone, so a contract
    // generated right after this edit carried the old address (CRM audit
    // 2026-11-06, CU-F04). Same pattern as the stage-gate save.
    [window._currentLead, window._leadDoc].forEach((o, i, arr) => {
      if (o && arr.indexOf(o) === i) Object.assign(o, updates);
    });
    // jobValue feeds the profit-panel margin math → re-render it too
    if (window.ProfitTracker && typeof window.ProfitTracker.renderCostPanel === 'function') {
      try { window.ProfitTracker.renderCostPanel('profitPanel', window._customerId); } catch (e) {}
    }
    // An outside invoice shows on the Invoices panel (CRM-005): repaint it.
    if (('externalInvoice' in updates) && typeof window.loadInvoices === 'function') {
      try { window.loadInvoices(window._customerId); } catch (e) {}
    }
    closeEditCustomerModal();
    // NBD-0308 (2026-12-15): the stage move (and its "fill these first" sheet)
    // runs BEFORE the "updated" toast. The toast used to land first, so the
    // sheet opening under it was easy to miss and the stage quietly stayed.
    if (_si.stage && typeof window.progressStage === 'function') {
      try { await window.progressStage(_si.stage); } catch (e) { console.warn('[editCustomer] stage move failed', e && e.message); }
    }
    if (typeof showToast === 'function') showToast('Customer info updated', 'success');
  } catch(e) {
    console.error('Save failed:', e);
    if (typeof showToast === 'function') showToast('Failed to save: ' + e.message, 'error');
  }
  btn.disabled = false;
  btn.textContent = 'SAVE CHANGES';
}

// Every Call and Text button on the page that dialed the old number dials the new
// one (2026-12-28). Only the header's Call link moved: the others kept dialing the
// number just corrected until a reload. A Text link keeps its message.
function repointPhoneLinks(oldPhone, newPhone) {
  const digits = (v) => String(v || '').replace(/\D/g, '');
  const key = (v) => digits(v).replace(/^1(?=\d{10}$)/, '');
  const was = key(oldPhone), now = digits(newPhone);
  if (was === key(newPhone)) return;
  document.querySelectorAll('a[href^="tel:"], a[href^="sms:"]').forEach((a) => {
    const m = /^(tel|sms):\+?(\d*)(.*)$/.exec(a.getAttribute('href') || '');
    if (!m || key(m[2]) !== was) return;
    a.setAttribute('href', m[1] + ':' + now + m[3]);
    if (a.closest('#roofActionRow')) a.hidden = !now;
  });
}

// Backdrop click + Esc dismiss are handled by nbdModal (batch-4 consolidation).

// Stage field, outside-invoice fields and the clickable stage badge (2026-12-12).
// Loaded here through ScriptLoader rather than its own customer.html tag (the
// page is at its boot script-tag ceiling). Both callers above null-guard it.
if (window.ScriptLoader && typeof window.ScriptLoader.load === 'function') {
  Promise.resolve(window.ScriptLoader.load('/pro/js/customer-stage-invoice.js?v=3')).catch(function () { /* Edit Info keeps its other fields */ });
}
