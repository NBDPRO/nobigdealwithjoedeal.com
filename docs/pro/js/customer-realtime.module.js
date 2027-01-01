
  import {
    collection, query, where, orderBy, onSnapshot, limit
  } from '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
  import {
    getFunctions, httpsCallable
  } from '/assets/vendor/firebase/10.12.2/firebase-functions.js';

  function escMsg(s) {
    return String(s == null ? '' : s)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }
  function fmtTime(ts) {
    if (!ts) return '';
    const d = ts.toDate ? ts.toDate() : new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const opts = sameDay
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    return d.toLocaleString(undefined, opts);
  }

  // Who the homeowner is, for the confirm line. customer.html keeps the open
  // lead on window._currentLead; the dashboard's job sheet looks it up in
  // window._leads by id. Falls back to "the homeowner".
  export function portalReplyName(leadId) {
    const nameOf = (l) => l ? (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || '') : '';
    const cur = window._currentLead;
    if (cur && (!cur.id || cur.id === leadId) && nameOf(cur)) return nameOf(cur);
    const hit = Array.isArray(window._leads) ? window._leads.find((l) => l && l.id === leadId) : null;
    return nameOf(hit) || 'the homeowner';
  }

  // A customer can write from a quote page without holding a project page link.
  const NO_PAGE = 'They had no project page link when they sent this. Send them one, or call or text: a reply here shows only on that page.';

  // The confirm step before replyToPortalMessage. In-tab nbdConfirm (both
  // pages load it; standalone-compat.js's copy takes a plain string, so a
  // string is passed) with a native confirm() fallback. Resolves true only
  // on an explicit yes.
  export function confirmPortalReply(leadId, text, note) {
    const who = portalReplyName(leadId);
    const possessive = who === 'the homeowner' ? "the homeowner's" : who + "'s";
    const message = 'Send this to ' + possessive + ' portal? They\'ll see it.\n\n"' + text + '"' + (note ? '\n\n' + note : '');
    if (typeof window.nbdConfirm === 'function') return Promise.resolve(window.nbdConfirm(message)).then((v) => v === true);
    return Promise.resolve(typeof window.confirm === 'function' && window.confirm(message) === true);
  }

  /**
   * Mount the portal-messages thread for ONE lead.
   *
   * 2026-09-17: extracted from what used to be a bare top-level
   * whenReady().then(...) that ran exactly once per page load, so this
   * feature could also mount inside the mobile job-detail overlay
   * (dashboard.html), which opens/closes the SAME markup for a DIFFERENT
   * lead repeatedly on one page load — a bare "run once" module can't do
   * that. This file is now pure export, no top-level side effects (same
   * split as voice-intelligence.js) — customer.html's auto-mount-once
   * behavior moved to customer-realtime-bootstrap.module.js, which calls
   * this same function; that keeps importing mountMessages elsewhere (e.g.
   * dashboard.html's bridge) from re-triggering an unrelated auto-mount.
   *
   * Callable more than once on one page. cleanup() unsubscribes the
   * snapshot listener AND removes the exact listener functions this mount
   * bound to the compose textarea/button — without that, re-mounting for a
   * second lead without unmounting the first would double-bind Send and
   * fire replyToPortalMessage twice per click.
   *
   * DOM lookups stay global document.getElementById() calls (not scoped to
   * a passed-in container) — deliberately: customer.html and dashboard.html
   * are different pages, so there is no id collision risk, and keeping the
   * lookups unscoped means the mobile job-detail panel just needs to carry
   * the SAME element ids, no querySelector-scoping rewrite of the render
   * logic that customer.html depends on today.
   */
  let noneText = '';   // the page's own "No messages yet" line, read once: a second mount can find "Loading" there

  export function mountMessages({ leadId, db }) {
    let allMessages = [];
    let unsubscribeMessages = null;
    // "No messages yet" is said once the server has answered. Until then the
    // thread is loading: it read as an empty conversation after every reload.
    let loaded = false;
    noneText = noneText || (document.getElementById('repMsgEmpty') || {}).textContent || '';

    function renderThread() {
      const threadEl = document.getElementById('repMsgThread');
      const emptyEl = document.getElementById('repMsgEmpty');
      if (!threadEl) return;
      if (emptyEl) emptyEl.textContent = loaded ? noneText : 'Loading messages…';
      if (allMessages.length === 0) {
        Array.from(threadEl.querySelectorAll('.rep-bubble')).forEach(n => n.remove());
        if (emptyEl) emptyEl.style.display = 'block';
        return;
      }
      if (emptyEl) emptyEl.style.display = 'none';
      Array.from(threadEl.querySelectorAll('.rep-bubble')).forEach(n => n.remove());

      // Sort oldest-first for natural conversation flow.
      const sorted = [...allMessages].sort((a, b) => {
        const ta = a.createdAt?.toMillis?.() || 0;
        const tb = b.createdAt?.toMillis?.() || 0;
        return ta - tb;
      });
      sorted.forEach(m => {
        const bubble = document.createElement('div');
        bubble.className = 'rep-bubble';
        const isRep = m.source === 'rep';
        // Rep messages on the right (you, the rep, viewing this page).
        bubble.style.cssText =
          'max-width:80%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.45;' +
          'word-wrap:break-word;align-self:' + (isRep ? 'flex-end' : 'flex-start') + ';' +
          'background:' + (isRep ? 'var(--orange, #A14A22)' : 'rgba(255,255,255,0.08)') + ';' +
          'color:' + (isRep ? 'var(--accent-fg)' : 'inherit') + ';' +
          'border-bottom-' + (isRep ? 'right' : 'left') + '-radius:4px;';
        const senderLabel = isRep ? 'You' : 'Homeowner';
        // Sent from a quote page (functions/quote-question.js): which quote, and
        // whether a reply typed here can reach them yet.
        const about = !isRep && m.label
          ? '<div style="font-size:12px;font-weight:700;margin-bottom:4px;">' + (m.kind === 'change_request' ? '✏️ ' : '❓ ') + escMsg(m.label) + '</div>' : '';
        const noPage = !isRep && m.projectPage === false
          ? '<small>' + escMsg(NO_PAGE) + '</small>' : '';
        bubble.innerHTML = about +
          '<div' + (about ? ' style="white-space:pre-wrap;"' : '') + '>' + escMsg(m.text) + '</div>' + noPage +
          '<div style="font-size:10px;opacity:0.75;margin-top:4px;text-align:' +
            (isRep ? 'right' : 'left') + ';">' +
            escMsg(senderLabel) + ' · ' + escMsg(fmtTime(m.createdAt)) +
          '</div>';
        threadEl.appendChild(bubble);
      });
      // Auto-scroll to latest
      threadEl.scrollTop = threadEl.scrollHeight;
    }

    function updateUnreadBadge() {
      const unread = allMessages.filter(m => m.source === 'homeowner' && !m.readByRecipient).length;
      // Two possible badge ids: customer.html's desktop nav (#msgUnreadBadge)
      // and the mobile job-detail Messages tab (#mJdMsgBadge) — only one of
      // the two exists on any given page, update whichever is present.
      ['msgUnreadBadge', 'mJdMsgBadge'].forEach((id) => {
        const badge = document.getElementById(id);
        if (!badge) return;
        if (unread > 0) {
          badge.textContent = String(unread);
          badge.style.display = 'inline-block';
        } else {
          badge.style.display = 'none';
        }
      });
    }

    const q = query(
      collection(db, 'leads', leadId, 'portal_messages'),
      orderBy('createdAt', 'asc'),
      limit(200)
    );
    renderThread();
    // Metadata changes too: an empty thread answered from this device's copy is
    // told apart from the server's own "none", and a message just written gets
    // its time (an estimate, until the server's) instead of no time at all.
    unsubscribeMessages = onSnapshot(q, { includeMetadataChanges: true },
      (snap) => {
        allMessages = [];
        snap.forEach(d => allMessages.push({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));
        loaded = loaded || allMessages.length > 0 || !(snap.metadata && snap.metadata.fromCache) || navigator.onLine === false;
        renderThread();
        updateUnreadBadge();
      },
      (err) => {
        console.warn('[rep-msg] snapshot error:', err.message);
        const threadEl = document.getElementById('repMsgThread');
        if (threadEl) {
          threadEl.innerHTML =
            '<div style="color:var(--ui-danger-text, #fca5a5);font-size:13px;text-align:center;padding:24px 12px;">' +
            'Could not load messages: ' + escMsg(err.message || err) + '</div>';
        }
      }
    );

    // Wire up compose + send.
    const textEl = document.getElementById('repMsgText');
    const sendBtn = document.getElementById('repMsgSend');
    const statusEl = document.getElementById('repMsgStatus');

    function onInput() {
      const has = textEl.value.trim().length > 0;
      sendBtn.disabled = !has;
      sendBtn.style.opacity = has ? '1' : '0.55';
    }

    // Live test 2026-12-12: the homeowner reply posted on the FIRST click,
    // right next to the internal note box. It now asks first: the homeowner
    // sees this in their portal, so Cancel (or Esc) leaves the text in the
    // box and sends nothing. `asking` stops a double-click opening two.
    let asking = false;

    async function onSend() {
      const text = textEl.value.trim();
      if (!text || asking) return;
      asking = true;
      let yes = false;
      try {
        const last = allMessages.filter((m) => m.source === 'homeowner').pop();   // oldest first
        yes = await confirmPortalReply(leadId, text, last && last.projectPage === false ? NO_PAGE : '');
      } catch (_) { yes = false; }
      asking = false;
      if (!yes) {
        if (statusEl) { statusEl.textContent = 'Not sent.'; statusEl.style.color = ''; }
        return;
      }
      sendBtn.disabled = true;
      const origLabel = sendBtn.textContent;
      sendBtn.textContent = 'Sending…';
      // CRM audit 2026-11-06 (CU-F17): clear an earlier error's red too.
      if (statusEl) { statusEl.textContent = ''; statusEl.style.color = ''; }
      try {
        const fn = httpsCallable(getFunctions(), 'replyToPortalMessage');
        const res = await fn({ leadId, text });
        if (res.data && res.data.success) {
          textEl.value = '';
          sendBtn.textContent = origLabel;
          sendBtn.style.opacity = '0.55';
          if (statusEl) statusEl.textContent = 'Sent ✓';
          setTimeout(() => { if (statusEl) statusEl.textContent = ''; }, 3000);
        } else {
          if (statusEl) statusEl.textContent = 'Send failed.';
          sendBtn.disabled = false;
          sendBtn.textContent = origLabel;
        }
      } catch (err) {
        if (statusEl) {
          statusEl.textContent = 'Error: ' + (err.message || 'try again');
          statusEl.style.color = 'var(--ui-danger-text, #fca5a5)';
        }
        sendBtn.disabled = false;
        sendBtn.textContent = origLabel;
      }
    }

    // Bind both-or-neither (matches the pre-refactor `if (!textEl ||
    // !sendBtn) return` guard exactly — one present without the other is a
    // markup bug, not a state either handler can operate in alone: onInput
    // reads sendBtn, onSend reads textEl).
    const composeBound = !!(textEl && sendBtn);
    if (composeBound) {
      textEl.addEventListener('input', onInput);
      sendBtn.addEventListener('click', onSend);
    }

    return {
      cleanup() {
        try { unsubscribeMessages && unsubscribeMessages(); } catch (_) {}
        if (composeBound) {
          textEl.removeEventListener('input', onInput);
          sendBtn.removeEventListener('click', onSend);
        }
      }
    };
  }
