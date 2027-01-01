/* ══════════════════════════════════════════════════════════════════════
   claim-checkpoint.js: what the claim checkpoint shows (J-122, 2026-12-29).

   Lazy: claim-evidence-log.js loads it (after claim-checkpoint-logic.js) the
   first time a Claim Details card paints, or when Reports opens. It adds:
     1. on the card, a "hold" notice while the company's checkpoint is on and
        the homeowner's claim date is not recorded;
     2. on the card, the supplement log (append-only) and its form;
     3. in Reports, the company's switch and the internal list of open
        insurance jobs with no claim date.
   Internal record-keeping only: nothing is drafted or sent, NBD does not
   handle or negotiate the claim (Ohio R.C. 3951 / KY KRS 367.628), and the
   log never says who received a supplement (open with Ohio counsel).
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (window.NBDClaimCheckpoint || !window.NBDClaimCheckpointLogic) return;
  var L = window.NBDClaimCheckpointLogic;
  var esc = window.nbdEsc || function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };
  function toast(msg, kind) { if (typeof window.showToast === 'function') window.showToast(msg, kind); }
  function companyTz() { var p = window._companyProfile || {}; return p.timeZone || p.timezone || 'America/New_York'; }
  function today() {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: companyTz() }); } catch (e) { return new Date().toISOString().slice(0, 10); }
  }
  function activityText(list) {
    return list.map(function (a) { return a.what + (a.date ? ' (' + a.date + ')' : ''); }).join(', ');
  }

  /* ── The card ───────────────────────────────────────────────────────── */

  function holdBlock(lead, editable) {
    if (!L.hold(lead, window._companyProfile)) return '';
    var acts = L.adjusterActivity(lead, companyTz());
    return '<div class="ccx-evi" data-claim-hold role="status">' +
      '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
        '<div class="ccx-ffbarlowco-fs11px-w700 ccx-evi-head">Adjuster contact on hold</div>' +
        (editable ? '<button type="button" data-action="openClaimEditor" data-arg="submitted" class="ccx-bgnone-bd1pxsolid-r8px">✎ Record claim date</button>' : '') +
      '</div>' +
      '<div class="ccx-cm-fs12px">Before new adjuster contact is logged, record that the homeowner submitted the claim, and the date they submitted it.</div>' +
      (acts.length ? '<div class="ccx-cm-fs12px-mt2px">Already on this job: ' + esc(activityText(acts)) + '. That history stays as it is.</div>' : '') +
    '</div>';
  }

  function entryRow(e) {
    var lines = [];
    if (e.ref) lines.push('Estimate or supplement: ' + e.ref);
    if (e.docsRef) lines.push('Photos and documentation: ' + e.docsRef);
    if (e.kind !== 'homeowner_copy') lines.push('Homeowner given a copy: ' + (e.copyDate || 'not recorded'));
    if (e.note) lines.push(e.note);
    return '<div class="ccx-evi-row"><div class="ccx-fx1-minw0">' +
      '<div class="ccx-ct-w600">' + esc(e.date) + ' · ' + esc(L.kindLabel(e.kind)) + '</div>' +
      lines.map(function (t) { return '<div class="ccx-cm-fs12px-mt2px">' + esc(t) + '</div>'; }).join('') +
    '</div></div>';
  }
  function supplementBlock(lead, editable) {
    var log = L.supplementLog(lead);
    return '<div class="ccx-evi" data-supplement-log>' +
      '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
        '<div class="ccx-ffbarlowco-fs11px-w700 ccx-evi-head">Supplement log' + (log.length ? ' · ' + log.length : '') + '</div>' +
        (editable ? '<button type="button" data-action="openSupplementLogEditor" class="ccx-bgnone-bd1pxsolid-r8px">＋ Log entry</button>' : '') +
      '</div>' +
      (log.length ? log.slice().reverse().map(entryRow).join('') : '<div class="ccx-cm-fs12px">Nothing logged yet.</div>') +
    '</div>';
  }

  /* ── The log form (customer page) ───────────────────────────────────── */

  window.openSupplementLogEditor = function () {
    if (window.NBDRole && typeof window.NBDRole.guard === 'function' && !window.NBDRole.guard()) return; // view-only roles
    var F = (window.ClaimPanel && window.ClaimPanel._form) || {};
    if (!F.field) return;
    var had = L.supplementLog(window._currentLead).some(function (e) { return e.kind !== 'homeowner_copy'; });
    var old = document.getElementById('supplementLogModal');
    if (old) old.remove();
    var bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.id = 'supplementLogModal';
    bg.innerHTML =
      '<div class="modal ccx-maxw560px-wd100-max86vh">' +
        '<div class="ccx-dflex-jcspacebet-aicenter-2">' +
          '<div class="ccx-ffbarlowco-fs20px-w800">Supplement log entry</div>' +
          '<button type="button" data-action="closeSupplementLogEditor" aria-label="Close" class="ccx-bgnone-bdnone-cm">×</button>' +
        '</div>' +
        '<div class="ccx-cm-fs12px">This records what already happened. It sends nothing, and an entry can\'t be changed or removed once saved.</div>' +
        F.row(F.selectField('Entry', 'slg_kind', L.KINDS, had ? 'resubmission' : 'submission')) +
        F.row(F.field('Date', 'slg_date', 'date', today(), '')) +
        F.row(F.field('Estimate or supplement', 'slg_ref', 'text', '', 'Its number or name')) +
        F.row(F.field('Photos and documentation', 'slg_docs', 'text', '', 'Where they are filed')) +
        F.row(F.field('Date the homeowner was given a copy (blank until then)', 'slg_copy', 'date', '', '')) +
        F.row(F.field('Note', 'slg_note', 'text', '', 'Optional')) +
        '<div class="ccx-dflex-gap10px-mt16px">' +
          '<button type="button" data-action="closeSupplementLogEditor" class="ccx-fx1-bgnone-bd1pxsolid">Cancel</button>' +
          '<button type="button" id="saveSupplementLogBtn" data-action="saveSupplementLogEntry" class="ccx-fx2-bgorange-bdnone">SAVE ENTRY</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(bg);
    if (window.nbdModal) window.nbdModal.open('supplementLogModal');
    else bg.classList.add('open');
  };
  window.closeSupplementLogEditor = function () {
    if (window.nbdModal) window.nbdModal.close('supplementLogModal');
    var el = document.getElementById('supplementLogModal');
    if (el) el.classList.remove('open');
  };
  window.saveSupplementLogEntry = async function () {
    var val = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
    var user = (window.auth && window.auth.currentUser) || window._user || {};
    var built = L.buildEntry({ kind: val('slg_kind'), date: val('slg_date'), ref: val('slg_ref'), docsRef: val('slg_docs'), copyDate: val('slg_copy'), note: val('slg_note') },
      { today: today(), by: user.uid });
    if (built.error) { toast(built.error, 'error'); return; }
    var btn = document.getElementById('saveSupplementLogBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'SAVING…'; }
    try {
      // arrayUnion only ever adds: the entries already there are never rewritten, even from a stale tab.
      await window.updateDoc(window.doc(window.db, 'leads', window._customerId), { supplementLog: window.arrayUnion(built.entry), updatedAt: new Date() });
      var lead = window._currentLead;
      if (lead) lead.supplementLog = (Array.isArray(lead.supplementLog) ? lead.supplementLog : []).concat([built.entry]);
      window.closeSupplementLogEditor();
      if (window.ClaimPanel) window.ClaimPanel.render('insurancePanel', lead);
      toast('Supplement entry logged', 'success');
    } catch (e) {
      console.error('Supplement log save failed:', e);
      toast('Failed to log the entry: ' + e.message, 'error');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'SAVE ENTRY'; }
  };

  /* ── Reports: the switch and the list ───────────────────────────────── */

  // The people firestore.rules lets write companyProfile: a company_admin, the platform admin, or a solo owner.
  function canSwitch() {
    var c = window._userClaims || {}, uid = (window._user && window._user.uid) || '';
    var role = String(c.role || '');
    return role === 'company_admin' || role === 'admin' || (!role && !!uid && (!c.companyId || c.companyId === uid));
  }
  function jobsOf(lead) {
    var J = window.NBDJobs;
    if (!J || typeof J.cardsFor !== 'function' || typeof J.forLead !== 'function') return [lead];
    try { var cards = J.cardsFor(lead, J.forLead(lead.id)); return cards && cards.length ? cards : [lead]; } catch (e) { return [lead]; }
  }
  function reportHtml(rows) {
    if (!rows.length) return '<div class="ccx-cm-fs12px ccx-mt12px">Every open insurance job has its claim date.</div>';
    var contact = rows.filter(function (r) { return r.flag === 'adjuster_contact_no_claim_date'; }).length;
    return '<div class="ccx-ct-w600 ccx-mt12px">Open insurance jobs with no claim date: ' + rows.length + '</div>' +
      '<div class="ccx-cm-fs12px">' + (contact ? 'Showing adjuster contact with no claim date: ' + contact : 'None of them shows adjuster contact.') + '</div>' +
      rows.map(function (r) {
        return '<div class="ccx-evi-row"><div class="ccx-fx1-minw0">' +
          '<div class="ccx-ct-w600"><a class="ccx-evi-ref" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>' +
            (r.flag === 'adjuster_contact_no_claim_date' ? ' <span class="ccx-evi-tag">Adjuster contact, no claim date</span>' : '') + '</div>' +
          '<div class="ccx-cm-fs12px-mt2px">Homeowner submitted the claim: ' + (r.submitted === 'yes' ? 'yes, date not recorded' : r.submitted === 'no' ? 'not yet' : 'not recorded') + '</div>' +
          (r.adjuster.length ? '<div class="ccx-cm-fs12px-mt2px">On file: ' + esc(activityText(r.adjuster)) + '</div>' : '') +
          '<div class="ccx-cm-fs12px-mt2px">Lead ID ' + esc(r.leadId) + (r.jobId ? ' · job ' + esc(r.jobId) : '') + '</div>' +
        '</div></div>';
      }).join('');
  }
  function renderReport() {
    var el = document.getElementById('claimCheckpointPanel');
    if (!el) {
      var above = document.getElementById('claimOutcomesPanel');
      var after = above && above.parentNode;
      if (!after || !after.parentNode) return;
      var panel = document.createElement('div');
      panel.className = 'panel mb-lg';
      panel.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">Insurance jobs</div><div class="panel-title">Claim dates</div></div><div class="meta-11">Internal</div></div>' +
        '<div class="panel-body" id="claimCheckpointPanel"></div>';
      after.parentNode.insertBefore(panel, after.nextSibling);
      el = document.getElementById('claimCheckpointPanel');
      if (!el) return;
      el.addEventListener('change', onSwitch);
    }
    var on = L.checkpointOn(window._companyProfile);
    var rows = on ? L.report((window._leads || []).reduce(function (all, l) { return l ? all.concat(jobsOf(l)) : all; }, []), companyTz()) : [];
    el.innerHTML =
      '<label class="ccx-evi-chklabel"><input type="checkbox" id="claimCheckpointSwitch" class="ccx-evi-chk"' + (on ? ' checked' : '') + (canSwitch() ? '' : ' disabled') + '> ' +
        '<span class="ccx-ct-w600">Hold new adjuster contact until the homeowner\'s claim date is recorded</span></label>' +
      '<div class="ccx-cm-fs12px">' + (on ? 'On for the whole company. Jobs already past this step keep their history.' : 'Off. Nothing is held and nothing is flagged.') + '</div>' +
      (on ? reportHtml(rows) : '');
  }
  async function onSwitch(ev) {
    var box = ev.target;
    if (!box || box.id !== 'claimCheckpointSwitch') return;
    var want = box.checked === true;
    box.disabled = true;
    try {
      if (!canSwitch()) throw new Error('only the owner or an admin can change this');
      await window._saveCompanyProfile({ claimCheckpoint: want });
      toast(want ? 'New adjuster contact now waits for the claim date' : 'The claim date hold is off', 'success');
    } catch (e) {
      toast('Not changed: ' + ((e && e.message) || 'could not save'), 'error');
    }
    renderReport();
  }

  window.NBDClaimCheckpoint = {
    blocks: function (lead, editable) { return holdBlock(lead || {}, editable) + supplementBlock(lead || {}, editable); },
    renderReport: renderReport
  };
})();
