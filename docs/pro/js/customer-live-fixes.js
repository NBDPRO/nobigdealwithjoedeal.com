/**
 * customer-live-fixes.js — customer-page fixes from Jo's 2026-12-10 live test (NBD-0133 / NBD-0256 / NBD-0223).
 * Lazy: loaded by customer-checklist.js render() via ScriptLoader, so it costs no boot bytes.
 *
 *   • claim facts buried in free-text notes → a "Found in notes" strip that fills ONLY blank claim fields, on a tap
 *     (carrier named twice with two different carriers is flagged, never guessed)
 *   • closed job → open reminders can be closed in one tap, "Start a roof / insurance job" (keeps history), "Reopen job"
 *   • no street number / no email → a visible warning with an Edit Info button
 *   • secondary contact / decision-maker (Gerry vs Kim Martinez / Tenmore Holdings) with call + text, calls logged
 *   • estimates for this customer that were saved with no leadId → "Attach to this customer"
 * Writes only on an explicit tap, only to this lead / this user's own estimates. No styles inline; classes live in customer-header.css.
 */
(function () {
  'use strict';
  var CARRIERS = ['State Farm', 'Allstate', 'Farmers', 'Progressive', 'USAA', 'Nationwide', 'Liberty Mutual', 'Erie', 'American Family', 'Travelers', 'Cincinnati Insurance', 'Westfield', 'Auto-Owners', 'Safeco', 'Hartford', 'Chubb', 'Country Financial', 'Grange', 'Amica', 'GEICO', 'Shelter', 'Homesite'];
  var CLOSED_DEFAULT = { service: 'install_complete', warranty: 'warranty_repaired' };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }

  // Pure: carrier / claim # / deductible out of free text. conflict=true when 2+ different carriers are named.
  function extractClaim(text) {
    var t = String(text || '');
    var found = [];
    CARRIERS.forEach(function (c) {
      if (new RegExp('\\b' + c.replace(/[-\s]/g, '[-\\s]?') + '\\b', 'i').test(t)) found.push(c);
    });
    var claim = null;
    var m = /claim\s*(?:#|no\.?|number|num)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,24})/i.exec(t);
    if (m && /\d/.test(m[1])) claim = m[1].toUpperCase();
    var ded = null;
    var d = /deductible[^$\d\n]{0,24}\$?\s*([\d,]{3,9}(?:\.\d\d)?)/i.exec(t);
    if (d) { var n = Number(d[1].replace(/,/g, '')); if (isFinite(n) && n > 0) ded = n; }
    return { carriers: found, carrier: found.length === 1 ? found[0] : null, conflict: found.length > 1, claimNumber: claim, deductible: ded };
  }

  function notesOf(lead) {
    return [lead.notes, lead.callNotes, lead.summary, lead.description].filter(function (x) { return typeof x === 'string'; }).join('\n');
  }
  function blank(v) { return v == null || v === '' || v === 0; }

  function addrOk(lead) { return /\d+\s+\S+/.test(String(lead.address || lead.street || '')); }

  function ensureCard() {
    var c = document.getElementById('nlfCard');
    if (c) return c;
    var anchor = document.getElementById('checklistPanel');
    if (!anchor || !anchor.parentNode) return null;
    c = document.createElement('div');
    c.id = 'nlfCard';
    c.className = 'panel nlf';
    anchor.parentNode.insertBefore(c, anchor);
    c.addEventListener('click', onClick);
    return c;
  }

  function _fs() { return window.db && window.updateDoc && window.doc; }
  function lid() { return window._customerId; }
  function toast(m, k) { if (typeof window.showToast === 'function') window.showToast(m, k || 'success'); }

  async function patchLead(patch) {
    await window.updateDoc(window.doc(window.db, 'leads', lid()), patch);
    window._currentLead = Object.assign({}, window._currentLead || {}, patch);
  }

  async function openTasks() {
    if (!(window.getDocs && window.query && window.collection && window.where)) return [];
    try {
      var s = await window.getDocs(window.query(window.collection(window.db, 'leads', lid(), 'tasks'), window.where('done', '==', false)));
      return s.docs.filter(function (d) { return (d.data() || {}).type !== 'event'; });
    } catch (e) { return []; }
  }

  async function orphanEstimates(lead) {
    var uid = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    if (!uid || !(window.getDocs && window.query && window.collection && window.where && window.limit)) return [];
    try {
      var s = await window.getDocs(window.query(window.collection(window.db, 'estimates'), window.where('userId', '==', uid), window.limit(200)));
      var nm = String((lead.firstName || '') + ' ' + (lead.lastName || '')).trim().toLowerCase() || String(lead.name || '').trim().toLowerCase();
      var street = String(lead.address || '').toLowerCase().split(',')[0].trim();
      return s.docs.filter(function (d) {
        var e = d.data() || {};
        if (e.leadId || e.deleted === true) return false;
        var en = String(e.customer || e.customerName || (e.customerInfo && e.customerInfo.name) || '').trim().toLowerCase();
        var ea = String(e.address || (e.customerInfo && e.customerInfo.address) || '').toLowerCase();
        return (nm && en && en === nm) || (street && street.length > 5 && ea.indexOf(street) !== -1);
      }).map(function (d) { return { id: d.id, label: (d.data().customer || d.data().customerName || 'Estimate') + (d.data().total ? ' · $' + Number(d.data().total).toLocaleString('en-US') : '') }; });
    } catch (e) { return []; }
  }

  async function apply(lead) {
    lead = lead || window._currentLead;
    if (!lead || !lid()) return;
    var card = ensureCard();
    if (!card) return;
    var h = '';

    // 1. claim facts in notes
    var ex = extractClaim(notesOf(lead));
    var carrierOn = lead.insCarrier || lead.insuranceCarrier;
    var fill = {};
    if (ex.carrier && blank(carrierOn)) fill.insCarrier = ex.carrier;
    if (ex.claimNumber && blank(lead.claimNumber)) fill.claimNumber = ex.claimNumber;
    if (ex.deductible && blank(lead.deductibleOrOwedByHO)) fill.deductibleOrOwedByHO = ex.deductible;
    card._fill = fill;
    var bits = [];
    if (fill.insCarrier) bits.push('Carrier ' + fill.insCarrier);
    if (fill.claimNumber) bits.push('Claim # ' + fill.claimNumber);
    if (fill.deductibleOrOwedByHO) bits.push('Deductible $' + Number(fill.deductibleOrOwedByHO).toLocaleString('en-US'));
    if (bits.length) h += '<div class="nlf-row"><span>Found in notes: ' + esc(bits.join(' · ')) + '</span> <button type="button" class="doc-btn" data-nlf="fill">Save to claim</button></div>';
    if (ex.conflict) h += '<div class="nlf-row nlf-warn" role="alert">Notes name more than one carrier (' + esc(ex.carriers.join(', ')) + '). Check the claim before relying on either.</div>';
    if (lead.callCarrierConflict === true) h += '<div class="nlf-row nlf-warn" role="alert">A call named a different carrier than the one on file. Confirm the carrier.</div>';

    // 2. missing contact info
    var miss = [];
    if (!addrOk(lead)) miss.push('street address');
    if (!lead.email) miss.push('email');
    if (miss.length) h += '<div class="nlf-row nlf-warn" role="alert">Missing ' + esc(miss.join(' and ')) + '. <button type="button" class="doc-btn" data-nlf="edit">Edit info</button></div>';

    // 3. secondary contact
    var sn = lead.secondaryContactName, sp = lead.secondaryContactPhone;
    if (sn || sp) {
      var d = digits(sp);
      h += '<div class="nlf-row">Also contact: <b>' + esc(sn || '') + '</b>' + (lead.secondaryContactRole ? ' · ' + esc(lead.secondaryContactRole) : '') +
        (d ? ' · <a href="tel:' + esc(d) + '" data-nlf="call" data-nbd-log-skip="1">' + esc(sp) + '</a> · <a href="sms:' + esc(d) + '" data-nbd-log-skip="1">Text</a>' : '') +
        ' <button type="button" class="doc-btn" data-nlf="sec">Edit</button></div>';
    } else {
      h += '<div class="nlf-row"><button type="button" class="doc-btn" data-nlf="sec">+ Add decision-maker / property manager</button></div>';
    }

    // 4. closed job
    var finished = window.JobCloseout && window.JobCloseout.isFinishedJob && window.JobCloseout.isFinishedJob(lead);
    if (finished) {
      var open = await openTasks();
      card._open = open;
      h += '<div class="nlf-row">This job is closed.' +
        (open.length ? ' <b>' + open.length + ' reminder' + (open.length === 1 ? '' : 's') + ' still open.</b> <button type="button" class="doc-btn" data-nlf="closetasks">Close ' + (open.length === 1 ? 'it' : 'all ' + open.length) + '</button>' : '') +
        ' <button type="button" class="doc-btn" data-nlf="newjob">Start a roof / insurance job</button>' +
        ' <button type="button" class="doc-btn" data-nlf="reopen">Reopen job</button></div>';
    }

    // 5. estimates not attached
    var orphans = await orphanEstimates(lead);
    card._orphans = orphans;
    orphans.slice(0, 3).forEach(function (o, i) {
      h += '<div class="nlf-row nlf-warn">Estimate not linked to this customer: ' + esc(o.label) + ' <button type="button" class="doc-btn" data-nlf="attach" data-i="' + i + '">Attach to this customer</button></div>';
    });

    card.innerHTML = h;
    card.hidden = !h;
  }

  async function onClick(ev) {
    var el = ev.target && ev.target.closest && ev.target.closest('[data-nlf]');
    if (!el) return;
    var card = document.getElementById('nlfCard');
    var lead = window._currentLead || {};
    var act = el.getAttribute('data-nlf');
    try {
      if (act === 'fill') {
        if (!_fs()) return;
        await patchLead(card._fill || {}); toast('Claim details saved'); apply(window._currentLead);
        if (window.ClaimPanel && window.ClaimPanel.render) { try { window.ClaimPanel.render('claimPanel', window._currentLead); } catch (e) {} }
      } else if (act === 'edit') {
        if (typeof window.openEditCustomerModal === 'function') window.openEditCustomerModal();
      } else if (act === 'closetasks') {
        var n = 0;
        for (var i = 0; i < (card._open || []).length; i++) {
          await window.updateDoc(card._open[i].ref, { done: true, completedAt: window.serverTimestamp ? window.serverTimestamp() : new Date().toISOString() }); n++;
        }
        toast(n + ' reminder' + (n === 1 ? '' : 's') + ' closed'); apply(lead);
      } else if (act === 'newjob') {
        if (window.NBDCustomerJobs && window.NBDCustomerJobs.openAdd) window.NBDCustomerJobs.openAdd();
      } else if (act === 'reopen') {
        var jt = String(lead.jobType || lead.type || '').toLowerCase();
        var target = CLOSED_DEFAULT[jt] || 'final_payment';
        if (typeof window.progressStage === 'function') await window.progressStage(target);
      } else if (act === 'call') {
        var reg = window.__NBD_CALL_REGISTRY;
        if (reg && reg.logCommunication) reg.logCommunication(lid(), 'call', 'Called ' + (lead.secondaryContactName || 'secondary contact') + ' at ' + (lead.secondaryContactPhone || ''));
      } else if (act === 'sec') {
        // Inline form (no native prompt): name, role, phone.
        var row = el.closest('.nlf-row');
        if (!row) return;
        row.innerHTML = '<input class="nlf-in" data-f="n" placeholder="Name" maxlength="80" aria-label="Contact name" value="' + esc(lead.secondaryContactName || '') + '">' +
          '<input class="nlf-in" data-f="r" placeholder="Role (property manager, spouse…)" maxlength="60" aria-label="Contact role" value="' + esc(lead.secondaryContactRole || '') + '">' +
          '<input class="nlf-in" data-f="p" type="tel" placeholder="Phone" maxlength="30" aria-label="Contact phone" value="' + esc(lead.secondaryContactPhone || '') + '">' +
          '<button type="button" class="doc-btn" data-nlf="secsave">Save</button> <button type="button" class="doc-btn" data-nlf="seccancel">Cancel</button>';
      } else if (act === 'seccancel') {
        apply(lead);
      } else if (act === 'secsave') {
        var r2 = el.closest('.nlf-row');
        var g = function (k) { var i = r2.querySelector('[data-f="' + k + '"]'); return i ? String(i.value || '').trim() : ''; };
        await patchLead({ secondaryContactName: g('n').slice(0, 80), secondaryContactRole: g('r').slice(0, 60), secondaryContactPhone: g('p').slice(0, 30) });
        toast('Contact saved'); apply(window._currentLead);
      } else if (act === 'attach') {
        var o = (card._orphans || [])[Number(el.getAttribute('data-i'))];
        if (!o) return;
        await window.updateDoc(window.doc(window.db, 'estimates', o.id), { leadId: lid() });
        toast('Estimate attached'); apply(lead);
      }
    } catch (e) {
      console.error('[customer-live-fixes]', e);
      toast('That did not save: ' + ((e && e.message) || 'try again'), 'error');
    }
  }

  window.NBDLiveFixes = { apply: apply, extractClaim: extractClaim };
})();
