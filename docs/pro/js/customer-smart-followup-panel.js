/**
 * customer-smart-followup-panel.js — Wave 113 (suggestion panel on customer page)
 *
 * Full UI for the W111 SmartFollowup engine. Where the W112
 * kanban pill is a glance-level signal, this panel is where the
 * rep ACTS: see the headline, the reasoning, the draft, and
 * one-click execute.
 *
 * Layout (rendered into a host div near the customer page action
 * bar — or auto-injected if the host is missing):
 *
 *   ┌──────────────────────────────────────────────────┐
 *   │ ⚡ Urgent · 90% confident                        │
 *   │ Call Sarah — they viewed your estimate 3× today  │
 *   │ Engaged customer (multi-view) but no rep activity│
 *   │ in 24h+. Engaged customers go cold fast — this is│
 *   │ the highest-leverage moment.                     │
 *   │                                                  │
 *   │ Draft (SMS):                                     │
 *   │ ┌──────────────────────────────────────────────┐ │
 *   │ │ Hi Sarah, saw you were just looking at the   │ │
 *   │ │ estimate — happy to walk through any         │ │
 *   │ │ questions. Got a minute?                     │ │
 *   │ └──────────────────────────────────────────────┘ │
 *   │                                                  │
 *   │  [📞 Call]  [💬 Send SMS]  [📧 Email]  [✕ Dismiss]│
 *   └──────────────────────────────────────────────────┘
 *
 * Action buttons:
 *   - Channel-primary action (📞/💬/📧 based on suggestion.channel)
 *     fires PortalLinkHelpers.smsForLead/emailForLead with the
 *     draft pre-filled. The W98 picker integration means the rep
 *     can still swap to a different template — the SmartFollowup
 *     draft becomes one option among the rep's saved templates.
 *   - Other channels render but are de-emphasized
 *   - Dismiss → hides the panel for this lead this session
 *     (W116 will track these dismissals to inform pattern learning)
 *
 * Path-gated to /pro/customer.html. Updates on:
 *   - DOMContentLoaded + 1.5s defer (so caches populate)
 *   - 'nbd:data-refreshed' event
 *
 * Compounds W111 (computeSuggestion), W41/W43/W98 (action
 * helpers + template picker), W85 (modal a11y patterns).
 */
(function () {
  'use strict';

  const __NBD_LOADED = window.__NBD_LOADED = window.__NBD_LOADED || {};
  if (__NBD_LOADED['customer-smart-followup-panel']) return;
  __NBD_LOADED['customer-smart-followup-panel'] = true;

  const PATH = window.location.pathname || '';
  if (!/\/pro\/customer(?:\.html)?$/.test(PATH)) return;

  // Per-session dismissed set so a rep doesn't see the same
  // suggestion repeatedly after acknowledging it. Cleared on
  // page reload — W116 will persist this to Firestore for
  // pattern learning.
  const _dismissedThisSession = new Set();

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  // One yes per send: the review sheet (js/send-confirm.js). executeSuggestion
  // then calls opts.confirm with the FINAL words (portal link filled in); this
  // says yes only when they are the words, subject and recipient the rep
  // approved on the sheet, with each "{portalUrl}" replaced by one https link.
  function matchesApproved(approved, subject, to, what) {
    if (!what || typeof what.text !== 'string') return false;
    if (String(what.to || '').trim() !== to) return false;
    if (what.channel === 'email' && what.subject !== subject) return false;
    const parts = String(approved == null ? '' : approved).split('{portalUrl}');
    if (parts.length === 1) return what.text === parts[0];
    const rx = new RegExp('^' + parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(https://\\S+)') + '$');
    const m = rx.exec(what.text);
    if (!m) return false;
    const urls = m.slice(1);
    return urls.every((u) => u === urls[0]);
  }

  // Follow-up guard (follow-up-guard.js, flag followUpGuard, 2026-12-29): the two files are fetched only with the flag
  // on. They answered, the job moved, or this week's most already went: the card says so and the buttons say "anyway".
  let _guardAsked = '';
  function loadGuard(lead) {
    if (_guardAsked === lead.id || !window.ScriptLoader || !(window.NBDFlags && window.NBDFlags.enabled('followUpGuard'))) return;
    _guardAsked = lead.id;
    window.ScriptLoader.load('/pro/js/follow-up-guard-logic.js?v=1').then(() => window.ScriptLoader.load('/pro/js/follow-up-guard.js?v=1'))
      .then(() => { if (window.NBDFollowUpGuard) window.NBDFollowUpGuard.load(lead.id); });
  }

  // ─── Render ──────────────────────────────────────────────────────
  // W114: render-once-then-enrich pattern. The heuristic suggestion
  // appears instantly (no waiting on the network), then we kick off
  // an AI enrichment in the background and re-render with the
  // improved headline/reasoning/draft when it returns. Failures
  // degrade silently — the heuristic version stays visible.
  function update() {
    const host = ensureHost();
    if (!host) return;
    const lead = window._currentLead;
    if (!lead || _dismissedThisSession.has(lead.id)) {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }
    if (!window.SmartFollowup
        || typeof window.SmartFollowup.computeSuggestion !== 'function') {
      host.style.display = 'none';
      return;
    }
    const sug = window.SmartFollowup.computeSuggestion(lead);
    if (!sug || sug.priority === 'wait' || sug.priority === 'monitor') {
      host.style.display = 'none';
      host.innerHTML = '';
      return;
    }
    loadGuard(lead);
    // Render the heuristic version immediately, then enrich.
    _renderSuggestion(host, lead, sug);
    if (typeof window.SmartFollowup.enrichSuggestionAI === 'function') {
      window.SmartFollowup.enrichSuggestionAI(lead).then(enriched => {
        // Defensive: skip if rep navigated to a different lead or
        // dismissed during the API call.
        if (!enriched || _dismissedThisSession.has(lead.id)) return;
        if (!window._currentLead || window._currentLead.id !== lead.id) return;
        // Skip the re-render if AI returned the same heuristic
        // (no enrichment happened — failure or API unavailable).
        if (!enriched._aiEnriched) return;
        _renderSuggestion(host, lead, enriched);
      }).catch(() => { /* silent — heuristic stays visible */ });
    }
  }

  function _renderSuggestion(host, lead, sug) {

    // Color register matches W112 kanban pill so cross-surface
    // priorities read identically. A4 (2026-10-05): the look lives in
    // css/customer-header.css (.csf-*), painted from theme tokens, so it
    // reads on light themes too (the old #fca5a5-style label inks were
    // pale-on-white there). Only the priority picks a class here.
    let tone, icon, label;
    if (sug.priority === 'urgent') {
      tone = 'urgent'; icon = '⚡'; label = 'Urgent';
    } else if (sug.priority === 'today') {
      tone = 'today'; icon = '💡'; label = 'Today';
    } else { // this-week
      tone = 'week'; icon = '👁'; label = 'This week';
    }

    const phone = String(lead.phone || '').replace(/\D+/g, '');
    const email = String(lead.email || '').trim();
    const channel = sug.channel || 'sms';
    const draft = sug.draft || '';
    // Live test 2026-12-12: the card showed the raw "{portalUrl}" token. A
    // portal link is minted (a write) only when the draft is sent. J-021 bug 14
    // (2026-12-14): the card no longer shows a "[portal link]" placeholder
    // either; it shows the words, and says the link is added when it sends.
    const split = (window.SmartFollowup && typeof window.SmartFollowup.splitPortalLink === 'function')
      ? window.SmartFollowup.splitPortalLink(draft)
      : { text: draft.split('{portalUrl}').join('').trim(), hadLink: draft.indexOf('{portalUrl}') !== -1 };
    const shownDraft = split.text;

    // Determine which channel button is the primary.
    // Primary = the suggestion's channel (tinted in the priority tone);
    // the others are quiet. Disabled = no contact info on file.
    const guard = window.NBDFollowUpGuard;
    const hold = guard ? guard.hold(lead) : null;
    const noWrite = !!hold && hold.code === 'dnc';
    const callPrimary  = channel === 'call';
    const smsPrimary   = channel === 'sms' && !hold;
    const emailPrimary = channel === 'email' && !hold;
    const cls = (primary, on) => 'csf-btn' + (primary ? ' is-primary' : '') + (on ? '' : ' is-off');

    const callBtnHtml = `
      <a class="${cls(callPrimary, phone)}" href="tel:${escapeHtml(phone)}"
        title="Call ${escapeHtml(lead.phone || '')}"
        ${phone ? "" : "data-csfp-stop-self=\"1\""}>📞 Call</a>`;

    const smsBtnHtml = `
      <button class="${cls(smsPrimary, phone)}" type="button" data-csf-action="sms"
        title="Review, then send the draft below">💬 SMS${hold ? ' anyway' : ''}</button>`;

    const emailBtnHtml = `
      <button class="${cls(emailPrimary, email)}" type="button" data-csf-action="email"
        title="Review, then send the draft below">📧 Email${hold ? ' anyway' : ''}</button>`;

    const dismissBtnHtml = `
      <button class="csf-btn csf-dismiss" type="button" data-csf-action="dismiss"
        title="Dismiss this suggestion (this session only)"
        aria-label="Dismiss suggestion">✕ Dismiss</button>`;

    const draftHtml = draft ? `
      <div class="csf-draft">
        <div class="csf-draft-label">
          Suggested ${escapeHtml(channel === 'email' ? 'email' : 'SMS')} · SMS/Email show it to you before anything sends
        </div>
        <div data-csf-draft class="csf-draft-text">${escapeHtml(shownDraft)}</div>
        ${split.hadLink ? '<div class="csf-draft-label">+ Their project portal link is added when it sends</div>' : ''}
      </div>` : '';

    host.innerHTML = `
      <div role="region" aria-label="Smart follow-up suggestion" class="csf-card csf-${tone}">
        <div class="csf-head">
          <span aria-hidden="true" class="csf-icon">${icon}</span>
          <span class="csf-label">${escapeHtml(label)}</span>
          <span class="csf-conf">· ${escapeHtml(String(sug.confidence))}% confident</span>
          ${sug._aiEnriched ? '<span title="AI-enriched suggestion" class="csf-ai">✨ AI</span>' : ''}
        </div>
        <div class="csf-headline">
          ${escapeHtml(sug.headline)}
        </div>
        <div class="csf-why">
          ${escapeHtml(sug.reasoning)}
        </div>
        ${hold ? '<div class="csf-why"><b>Not now:</b> ' + escapeHtml(hold.why) + '</div>' : ''}
        ${draftHtml}
        <div class="csf-acts">
          ${phone ? callBtnHtml + (noWrite ? '' : smsBtnHtml) : ''}
          ${email && !noWrite ? emailBtnHtml : ''}
          ${dismissBtnHtml}
        </div>
      </div>`;
    // The draft as written (token intact) for the send; the card shows it
    // without the token.
    host.__csfDraft = draft;
    host.style.display = '';
    wireActions(host, lead);
  }

  function wireActions(host, lead) {
    // Review before it sends (Jo's live test, 2026-12-10: the AI's SMS / Email buttons sent the draft on the tap). The sheet
    // (js/send-confirm.js, lazy) shows who and what, lets the rep edit, and sends nothing until Send. null = not confirmed
    // (cancelled, or the sheet could not load): the caller sends nothing.
    // J-021 bug 14 (2026-12-14): an email also shows who it goes out from (the
    // server's sender, read-only) and offers the customer's newest Quick Quote,
    // whose own send screen attaches the PDF and can add a card payment link.
    const _quickQuotes = () => {
      const rows = window.NBDCustomerEstimateRows;
      const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return (window._customerEstimates || [])
        .filter((e) => e && e.id && e.type === 'quick_quote' && !e.deleted
          && !(rows && typeof rows.isJunkEstimate === 'function' && rows.isJunkEstimate(e)))
        .map((e) => ({ id: e.id, label: (e.title ? String(e.title) : 'Quick Quote') + ' · ' + ((rows && typeof rows.pickState === 'function' && rows.pickState(e) || {}).prices || money(e.grandTotal != null ? e.grandTotal : e.amount)) }));
    };
    const _confirmSend = async (channel, lead, draft, hadLink) => {
      const first = String(lead.firstName || '').trim();
      const email = channel === 'email';
      try {
        await window.ScriptLoader.load('/pro/js/send-confirm.js?v=3');
        const C = window.NBDComms;
        return await window.NBDSendConfirm.ask({
          channel: channel,
          name: ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || lead.name,
          to: String((email ? lead.email : lead.phone) || '').trim(),
          draft: draft || ('Hi' + (first ? ' ' + first : '') + (email ? ',\n\nWanted to check in on your project. When is a good time to connect?\n' : ', checking in on your project — any questions?')),
          subject: 'Quick note about ' + (window.SmartFollowup && window.SmartFollowup.projectWords ? window.SmartFollowup.projectWords(lead) : 'your project') + (first ? ', ' + first : ''),
          portalLink: !!hadLink,
          from: email ? ((C && typeof C.peekEmailSender === 'function') ? C.peekEmailSender().catch(() => null) : null) : undefined,
          quotes: email && typeof window.openQuickQuote === 'function' ? _quickQuotes() : undefined
        });
      } catch (e) { return null; }
    };
    host.querySelectorAll('[data-csf-action]').forEach(btn => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const action = btn.getAttribute('data-csf-action');
        // Prefer the AI-enriched suggestion when the panel already has one
        // (draft text the rep is looking at). Fall back to fresh heuristic.
        const liveSug = (window.SmartFollowup && typeof window.SmartFollowup.computeSuggestion === 'function')
          ? window.SmartFollowup.computeSuggestion(lead) : null;
        // Draft currently rendered in the panel (escape-safe textContent).
        const draftEl = host.querySelector('[data-csf-draft]');
        const draftText = typeof host.__csfDraft === 'string' ? host.__csfDraft.trim()
          : draftEl ? (draftEl.textContent || '').trim() : (liveSug && liveSug.draft) || '';

        if (action === 'sms' || action === 'email') {
          btn.disabled = true;
          try {
            const channel = action === 'email' ? 'email' : 'sms';
            // The sheet shows the words without the link token and asks, with a
            // ticked box, whether to add the portal link (made only when it
            // sends). No placeholder is ever shown or sent (J-021 bug 14).
            const SFx = window.SmartFollowup;
            const strip = (s) => ((SFx && typeof SFx.splitPortalLink === 'function')
              ? SFx.splitPortalLink(s)
              : { text: String(s || '').split('{portalUrl}').join('').split('[portal link]').join('').trim(), hadLink: /\{portalUrl\}|\[portal link\]/.test(String(s || '')) });
            const shown = strip(draftText);
            const okd = await _confirmSend(channel, lead, shown.text, shown.hadLink);
            if (okd && okd.openQuote && typeof window.openQuickQuote === 'function') {
              const est = (window._customerEstimates || []).find((e) => e && String(e.id) === String(okd.openQuote));
              if (est) window.openQuickQuote(est);
              return;
            }
            if (okd && okd.newQuote && typeof window.openQuickQuote === 'function') { window.openQuickQuote(); return; }
            if (!okd || typeof okd.draft !== 'string' || !okd.draft.trim()) return;
            const addLink = okd.addPortalLink === true;
            const approved = strip(okd.draft).text + (addLink ? '\n\n{portalUrl}' : '');
            // A portal suggestion sent without its link is a plain follow-up,
            // not a portal_link (transactional) email.
            const sendSug = (!addLink && liveSug && liveSug.action === 'send-portal')
              ? Object.assign({}, liveSug, { action: channel === 'email' ? 'email' : 'text' }) : liveSug;
            const to = String((channel === 'email' ? lead.email : lead.phone) || '').trim();
            if (window.SmartFollowup && typeof window.SmartFollowup.executeSuggestion === 'function') {
              const result = await window.SmartFollowup.executeSuggestion(lead, sendSug, {
                channel: channel,
                draft: approved,
                subject: okd.subject,
                // The sheet was the yes; this only checks that the final words
                // (portal link filled in) are the ones the rep approved.
                confirm: (what) => matchesApproved(approved, okd.subject, to, what),
              });
              // A platform REFUSAL (success:false, mode 'platform') is final on
              // BOTH channels — NBDComms owns the whole outcome and has already
              // told the rep why (SMS: opted out, opt-out status unknown,
              // signed out; email: 401 signed out, 403 role not allowed to
              // send). Falling back to smsForLead/emailForLead re-posted a
              // DIFFERENT message (the portal-link text/email, sent with no
              // further prompt unless the rep has 2+ templates, after minting
              // a portal token) straight after the refusal — a second send
              // attempt the rep never asked for. Refusals are per-channel: an
              // SMS refusal never switches to email here; the Email button
              // stays available for the rep to choose deliberately. Only
              // local pre-flight failures (comms not loaded, a missing
              // contact field, no result) keep the helper fallback — nothing
              // was refused there.
              //
              // Live test 2026-12-12: the fallback runs only where nothing was
              // tried (comms not loaded, a missing contact field). Not after a
              // No on the confirm, not when the portal link couldn't be made
              // (the helper would send a different message), and not on an
              // unknown outcome: a second, different message the rep never
              // saw is exactly what the confirm step exists to stop.
              if (result && result.success && window.NBDFollowUpGuard) window.NBDFollowUpGuard.noteFollowUp(lead);
              const refused = !!result && result.success === false && result.mode === 'platform';
              const localOnly = !!result && result.success === false
                && ['comms-unavailable', 'no-phone', 'no-email'].indexOf(result.error) !== -1;
              if (result && result.success === false && result.message && !refused
                  && typeof window.showToast === 'function') {
                window.showToast(result.message, 'error');
              }
              if (localOnly && !refused) {
                // Fallback: portal-link helpers (prefilled native client).
                if (action === 'sms' && window.PortalLinkHelpers
                    && typeof window.PortalLinkHelpers.smsForLead === 'function') {
                  window.PortalLinkHelpers.smsForLead(lead);
                } else if (action === 'email' && window.PortalLinkHelpers
                    && typeof window.PortalLinkHelpers.emailForLead === 'function') {
                  window.PortalLinkHelpers.emailForLead(lead);
                }
              }
            } else if (action === 'sms' && window.PortalLinkHelpers
                && typeof window.PortalLinkHelpers.smsForLead === 'function') {
              if (window.SmartFollowup && window.SmartFollowup.recordOutcome) {
                window.SmartFollowup.recordOutcome(lead.id, 'acted', liveSug);
              }
              window.PortalLinkHelpers.smsForLead(lead);
            } else if (action === 'email' && window.PortalLinkHelpers
                && typeof window.PortalLinkHelpers.emailForLead === 'function') {
              if (window.SmartFollowup && window.SmartFollowup.recordOutcome) {
                window.SmartFollowup.recordOutcome(lead.id, 'acted', liveSug);
              }
              window.PortalLinkHelpers.emailForLead(lead);
            }
          } finally {
            btn.disabled = false;
          }
        } else if (action === 'dismiss') {
          if (window.SmartFollowup && window.SmartFollowup.recordOutcome) {
            window.SmartFollowup.recordOutcome(lead.id, 'dismissed', liveSug);
          }
          _dismissedThisSession.add(lead.id);
          update();
        }
      });
    });
    // W116: also record the call action when the rep clicks the
    // tel: anchor — captures the most-frequent action type in
    // the field.
    host.querySelectorAll('a[href^="tel:"]').forEach(a => {
      a.addEventListener('click', () => {
        if (!window.SmartFollowup || !window.SmartFollowup.recordOutcome) return;
        const sug = (typeof window.SmartFollowup.computeSuggestion === 'function')
          ? window.SmartFollowup.computeSuggestion(lead) : null;
        window.SmartFollowup.recordOutcome(lead.id, 'acted', sug);
      });
    });
  }

  // ─── Host injection ──────────────────────────────────────────────
  // The customer page doesn't have a stable "smart-followup-panel"
  // div by default. Inject one above the action bar (#quick-action-bar
  // or .quick-actions), or fall back to right after the meta-row.
  function ensureHost() {
    let host = document.getElementById('smartFollowupPanel');
    if (host) return host;
    const anchor =
      document.querySelector('.quick-actions') ||
      document.getElementById('customerIdBadge') ||
      document.querySelector('.meta-row');
    if (!anchor || !anchor.parentNode) return null;
    host = document.createElement('div');
    host.id = 'smartFollowupPanel';
    host.style.display = 'none';
    anchor.parentNode.insertBefore(host, anchor);
    return host;
  }

  // ─── Init ────────────────────────────────────────────────────────
  function init() {
    setTimeout(update, 1500);
    window.addEventListener('nbd:data-refreshed', update);
    window.addEventListener('nbd:follow-up-guard', update);
    window.addEventListener('nbd:flags-loaded', () => { if (window._currentLead) loadGuard(window._currentLead); });
  }

  const CustomerSmartFollowupPanel = {
    update,
    dismiss: (id) => { _dismissedThisSession.add(id); update(); },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();


(function(){if(window._NBD_CSFP_DELEGATE)return;window._NBD_CSFP_DELEGATE=true;document.addEventListener('click',function(ev){var t=ev.target.closest&&ev.target.closest('[data-csfp-stop-self="1"]');if(t&&ev.target===t)ev.preventDefault();});})();
