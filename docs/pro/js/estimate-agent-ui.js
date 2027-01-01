/**
 * estimate-agent-ui.js: the owner's two controls for a bot's DRAFT roof estimates (Joe's job J-110, 2026-12-29).
 *
 *   Agent inbox            the DRAFT estimate row, and "Open in the Estimate Builder": the roof facts go into the
 *                          owner's own builder (js/estimate-agent-draft.js), which prices them again; saving it
 *                          there is what makes it an estimate. Nothing here is on the customer's record.
 *   Settings, Bots & API   "This key may draft roof estimates", on the one key the server says may ever have it.
 *
 * Lazy, and it costs the dashboard's first load almost nothing: agent-inbox.js fetches it when a draft is waiting, and
 * Settings fetches it through prod-flags-panel.js. It then watches the two places it draws in, so neither of those
 * boot files has to know how a draft looks.
 */
(function () {
  'use strict';
  const doc = window.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (n) => { const v = Number(n) || 0, c = Math.round(v * 100) % 100 ? 2 : 0; return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: c, maximumFractionDigits: c }); };
  const say = (m, k) => { if (window.showToast) window.showToast(m, k || 'info'); };
  const ask = (m) => (window.nbdConfirm ? window.nbdConfirm(m) : Promise.resolve(window.confirm(m)));

  // ── Agent inbox ──────────────────────────────────────────────────────
  const KIND = 'estimate_draft';
  let _seen = {}; // the drafts on screen, by id; read again each time the inbox opens

  /** How the picked package's price was worked out (estimate-agent-draft.js math): label → text. Yours to see only. */
  function mathRows(m) {
    if (!m || !m.charges) return [];
    const n = (v) => Number(v || 0).toLocaleString('en-US');
    return [
      ['Squares billed:', n(m.squares) + (m.minSquares ? ' (your house minimum)' : ' (' + n(m.roofSqft) + ' sq ft plus ' + n(m.wastePct) + '% waste' + (m.roundedUp ? ', rounded up' : '') + ')') + ' at ' + usd(m.perSquare) + ' a square'],
      ['Charges:', m.charges.map((c) => c.label + ' ' + usd(c.amount)).join(', ') + '. Subtotal ' + usd(m.subtotal)],
      ['Tax:', n(Math.round(m.taxRate * 1e5) / 1e3) + '%, ' + usd(m.tax) + (m.rounding ? '. ' + (m.jobMinimum ? 'Job minimum ' : 'Rounding ') + usd(m.rounding) : '') + '. Total ' + usd(m.total)],
      ['Scope, ' + m.scope.length + ' lines:', m.scope.map((l) => l.name + ' ' + n(l.qty) + ' ' + l.unit).join('; ')],
    ];
  }

  let _ins = {}; // the insurance warning per draft on screen, '' when there is none
  /** Did this customer turn out to have an insurance job? Looked at again here: jobs change while a draft waits. */
  async function insuranceNote(leadId) {
    const S = window.ScriptLoader, N = window.NBDJobs, J = window.NBDJurisdiction;
    if (!window.NBDEstimateAgentDraft && S && S.load) await S.load('js/estimate-agent-draft.js?v=1');
    const lead = (window._leads || []).find((l) => l && l.id === leadId);
    if (!window.NBDEstimateAgentDraft || !N || !J || !lead) throw new Error('not loaded');
    const hit = window.NBDEstimateAgentDraft.insuranceOn(lead, await N.loadLead(leadId), J);
    return !hit ? '' : hit.why === 'title' ? 'This customer has a job titled "' + hit.title + '", so it may be an insurance job.' : 'This customer has an insurance job.';
  }

  /** One waiting draft as an inbox row. name: the customer, as the inbox shows it. */
  function rowHtml(it, name) {
    const id = esc(it.id), e = it.estimate || {};
    _seen[it.id] = it;
    const why = it.quinnNote ? '<div class="ai-qnote">' + esc((it.verified ? 'Fact check: ' : '⚠ Fact check: ') + it.quinnNote) + '</div>' : '';
    const line = (label, text) => (text ? '<div class="ai-qnote"><b>' + label + '</b> ' + esc(text) + '</div>' : '');
    return '<div class="ai-item" id="aiItem-' + id + '">' +
      '<div class="ai-top"><span class="ai-kind">🧾 DRAFT estimate</span><span class="ai-cust">' + esc(name) + '</span></div>' +
      '<div class="ai-meta">drafted by ' + esc(it.bot || 'Agent') + ' · full roof replacement · not approved, not sent</div>' + why +
      line('⚠ Check first:', _ins[it.id] && _ins[it.id] + ' This draft is a cash estimate.') +
      line('Packages:', (e.packages || []).map((p) => p.name + ' ' + usd(p.total) + (p.key === e.package ? ' (picked)' : '')).join(', ')) +
      mathRows(e.math).map((r) => line(r[0], r[1])).join('') +
      line('Roof:', (e.facts || []).map((f) => f.label + ' ' + f.value).join(', ') + (e.county ? ', ' + e.county : '')) +
      line('Measured by:', e.measuredBy) +
      line('Not given:', (e.assumed || []).join('; ')) +
      line('Note:', it.reason) +
      '<div class="ai-actions"><button type="button" class="ai-btn" data-ai-act="dismiss" data-ai-id="' + id + '">Toss</button>' +
      '<button type="button" class="ai-btn" data-ai-act="approve" data-ai-id="' + id + '">Done with it</button>' +
      '<button type="button" class="ai-btn is-primary" data-ai-act="estimate" data-ai-id="' + id + '">Open in the Estimate Builder</button></div></div>';
  }

  const nameOf = (leadId) => {
    const l = (window._leads || []).find((x) => x && x.id === leadId);
    return l ? (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer') : 'Customer not on your board';
  };
  /** Swap the plain rows the inbox drew for this kind with the real ones. */
  async function dress(list) {
    const rows = Array.from(list.querySelectorAll('.ai-item')).filter((r) => { const k = r.querySelector('.ai-kind'); return k && k.textContent === KIND; });
    for (const row of rows) {
      const id = row.id.replace(/^aiItem-/, '');
      try {
        if (!_seen[id]) {
          const snap = await window.getDoc(window.doc(window.db || window._db, 'agent_inbox', id));
          if (!snap.exists() || !snap.data().estimate) continue;
          _seen[id] = Object.assign({ id }, snap.data());
        }
        if (_ins[id] === undefined) _ins[id] = await insuranceNote(_seen[id].leadId).catch(() => '');
        if (row.isConnected) row.outerHTML = rowHtml(_seen[id], nameOf(_seen[id].leadId));
      } catch (e) { console.warn('[estimate-agent-ui] draft not read:', (e && e.code) || e); }
    }
  }
  const _watched = new WeakSet();
  /** Run fn now and each time el's own children are drawn again. */
  function watch(el, fn) {
    if (!el || _watched.has(el)) return;
    _watched.add(el);
    new MutationObserver(() => fn(el)).observe(el, { childList: true });
    fn(el);
  }

  async function openEstimate(id) {
    const it = _seen[id];
    if (!it) return false;
    try {
      if (window.ScriptLoader && window.ScriptLoader.loadBundle) await window.ScriptLoader.loadBundle('estimates');
      if (window.ScriptLoader && window.ScriptLoader.load) await window.ScriptLoader.load('js/estimate-agent-draft.js?v=1');
      const D = window.NBDEstimateAgentDraft;
      if (!D) throw new Error('not loaded');
      if (!(window._leads || []).some((l) => l && l.id === it.leadId)) { say('That customer is not on your board, so the draft cannot be opened.', 'error'); return false; }
      const ins = await insuranceNote(it.leadId).catch(() => 'This customer\'s jobs could not be checked for an insurance job.');
      if (ins && !(await ask(ins + ' This draft is a cash estimate and may ask for a deposit. Open it anyway?'))) return false;
      if (window.NBDAgentInbox) window.NBDAgentInbox.close();
      const opened = D.openInBuilder(it, (r) => {
        if (!r) say('The draft is open, but it has no price yet. Check the roof size.', 'warning');
        else if (r.changed) say('Your prices changed since this draft: it was ' + usd(r.was) + ', now ' + usd(r.total) + '. Check it, then save it to keep it.', 'warning');
        else say('Draft open at ' + usd(r.total) + '. Check it, then save it to keep it.', 'success');
      });
      if (!opened) say('That draft could not be opened. Toss it and ask for a new one.', 'error');
      return opened;
    } catch (e) {
      say('The Estimate Builder did not load. Check your connection and try again.', 'error');
      return false;
    }
  }

  doc.addEventListener('click', async (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-ai-act="estimate"]');
    if (!t) return;
    t.disabled = true;
    if (!(await openEstimate(t.dataset.aiId))) t.disabled = false;
  });

  // ── Settings, Bots & API ─────────────────────────────────────────────
  function switchHtml(id, on) {
    return '<label class="ab-switch"><input type="checkbox" data-ab-draft-key="' + esc(id) + '"' + (on ? ' checked' : '') + '> <span>This key may draft roof estimates</span></label>' +
      '<div class="ab-meta">Drafts only, at your Company Prices. They wait in your Agent inbox. It can’t set a price, send, sign or delete.</div>';
  }
  /** The key list was drawn: ask the server which key may have the switch. Only NBD's page has a Henry card at all. */
  async function dressKeys(mount) {
    if (!mount.querySelector('[data-ab-id="marcus"]') || !window._httpsCallable || !window._functions) return;
    try { fill(mount, ((await window._httpsCallable(window._functions, 'listAgentKeys')({})).data || {}).keys); }
    catch (e) { console.warn('[estimate-agent-ui] keys not read:', (e && e.code) || e); }
  }

  /** Put the switch under each active key that may have it (draftEstimates true or false; never null). */
  function fill(mount, keys) {
    (keys || []).filter((k) => k && typeof k.draftEstimates === 'boolean').forEach((k) => {
      const btn = Array.from(mount.querySelectorAll('[data-ab-act="revoke"]')).filter((b) => b.dataset.abId === k.id)[0];
      const row = btn && btn.closest('.ab-key-row');
      const has = Array.from(mount.querySelectorAll('[data-ab-draft-key]')).some((b) => b.dataset.abDraftKey === k.id);
      if (row && !has) row.insertAdjacentHTML('afterend', switchHtml(k.id, k.draftEstimates));
    });
  }

  doc.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (!t || !t.matches || !t.matches('#agentBotsMount [data-ab-draft-key]')) return;
    const on = !!t.checked;
    if (on && !(await ask('Let this key draft roof estimates? They stay drafts in your Agent inbox until you approve one.'))) { t.checked = false; return; }
    t.disabled = true;
    try {
      // The page is already signed in and showing keys, so the callable SDK is up.
      await window._httpsCallable(window._functions, 'saveAgentSettings')({ keyGrant: { id: t.dataset.abDraftKey, grant: 'estimate_draft', on } });
      say(on ? 'This key may draft estimates' : 'This key can no longer draft estimates', 'success');
      if (window.NBDAgentBots) await window.NBDAgentBots.load();
    } catch (e) { t.checked = !on; t.disabled = false; say((e && e.message) || 'Could not save', 'error'); }
  });

  // ── Where it draws ───────────────────────────────────────────────────
  function look() {
    if (!doc.getElementById('aiOverlay')) { _seen = {}; _ins = {}; }
    watch(doc.getElementById('aiList'), dress);
    watch(doc.getElementById('agentBotsMount'), dressKeys);
  }
  // The inbox is a new overlay on <body> each time; the Bots tab's box arrives with the Settings view.
  watch(doc.body, look);
  doc.addEventListener('click', () => setTimeout(look, 0));

  window.NBDEstimateAgentUI = { rowHtml, insuranceNote, openEstimate, switchHtml, fill, dress, dressKeys };
})();
