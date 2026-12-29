/**
 * sub-signoff.js: "Job sheet link" on the customer page, under Production (flag subSignoff, off unless it is
 * switched on; ADD-07, 2026-12-29).
 *
 * Makes a link one sub opens with no login to read this job's sheet (the same no-price text as "Send the job
 * sheet"), type their name and confirm they read it (docs/pro/job-sheet.html). Copy only: nothing here texts, emails
 * or shares it. The server (functions/sub-signoff.js) keeps a hash of the link, so it is shown once.
 * A sub with papers missing gets a warning here and nothing else: no job, link or sub is ever blocked.
 *
 * Loaded by production.js on the customer page, only with the flag on. The top half is pure:
 * tests/sub-signoff-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const DAYS = [[1, '1 day'], [3, '3 days'], [7, '7 days'], [14, '14 days']];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  /** The papers this sub is short of, as one line ('' = none). chips = NBDSubPaperworkLogic.chipsFor. */
  function paperLine(chips) {
    const bad = (chips || []).filter((c) => c && c.rank > 0).map((c) => c.label + ': ' + c.text);
    return bad.length ? 'Sub paperwork to sort out. ' + bad.join('. ') + '. You can still use this sub.' : '';
  }

  /** The panel's inside. s: { sub, loading, busy, link, signed, url, days, papers } */
  function bodyHtml(s) {
    if (!s.sub) return '<div class="pr-muted">Pick a sub for this job first.</div>';
    if (s.loading) return '<div class="pr-muted">Checking…</div>';
    const off = s.busy ? ' disabled' : '', on = !!(s.link && s.link.state === 'on');
    let h = s.papers ? '<div class="pr-warn">' + esc(s.papers) + '</div>' : '';
    if (s.signed) {
      h += '<div>✓ ' + esc(s.signed.name) + ' confirmed they read the job sheet on ' + esc(when(s.signed.at)) + '.</div>'
        + (s.signed.changed ? '<div class="pr-warn">The job sheet has changed since then. Make a new link if they need to read it again.</div>' : '');
    }
    if (s.url) {
      h += '<div class="pr-edit"><label class="pr-field pr-field-wide">The link<input type="text" id="ssoUrl" readonly value="' + esc(s.url) + '"></label>'
        + '<button type="button" class="btn btn-orange pr-save" data-sso-act="copy">Copy link</button>'
        + '<div class="pr-muted">Copy it now and send it to the sub yourself. The app does not send it, and cannot show it again after you leave this page.</div></div>';
    } else if (s.link) {
      h += '<div class="pr-muted">' + (on ? 'A link is on until ' + esc(when(s.link.expiresAt)) + (s.signed ? '.' : '. Not confirmed yet.') : s.link.state === 'off' ? 'The last link is turned off.' : 'The last link has run out.') + '</div>';
    }
    h += '<div class="pr-row"><label class="pr-field">Works for<select id="ssoDays">' + DAYS.map((d) => '<option value="' + d[0] + '"' + (d[0] === (s.days || 7) ? ' selected' : '') + '>' + d[1] + '</option>').join('') + '</select></label>'
      + '<button type="button" class="btn ' + (on ? 'btn-ghost' : 'btn-orange') + ' pr-small" data-sso-act="make"' + off + '>' + (on ? 'Make a new link' : 'Make a link') + '</button>'
      + (on ? '<button type="button" class="btn btn-ghost pr-small" data-sso-act="off"' + off + '>Turn it off</button>' : '') + '</div>';
    return h + '<div class="pr-muted">' + (on ? 'A new link turns this one off. ' : '') + 'The sub sees your company name and the job sheet as it reads now, with no prices. They type their name to say they read it.</div>';
  }

  const api = { paperLine, bodyHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  const doc = root.document, $ = (id) => doc.getElementById(id);
  const P = () => root.NBDProduction, cp = () => (P() && P()._state) || {};
  const allowed = () => !!(root.NBDFlags && root.NBDFlags.enabled('subSignoff')) && (root._userClaims || {}).role !== 'viewer';
  const S = { key: '', sub: null, loading: false, hidden: false, busy: false, said: '', link: null, signed: null, url: '', days: 7, papers: '' };

  async function call(action, extra) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = root._functions || mod.getFunctions();
      root._httpsCallable = root._httpsCallable || mod.httpsCallable;
    }
    const c = cp(), r = await root._httpsCallable(root._functions, 'subSignoffLink')(Object.assign({ action, leadId: c.leadId, jobId: root._focusJobId || null, subId: S.sub.id }, extra));
    return (r && r.data) || {};
  }
  const sheet = () => P().jobSheetText(cp().lead, cp().orders);
  // The server's own sentence when it said why; anything else in plain words.
  const why = (e) => (/failed-precondition|invalid-argument|resource-exhausted/.test(String(e && e.code)) && e.message ? e.message : 'That did not go through. Check your connection and try again.');

  function render() {
    const host = $('productionPanel'), c = cp();
    let el = $('subSignoff');
    if (!host || !host.parentNode || !c.lead) return;
    const sub = P().subById(c.lead.subId), key = c.leadId + '/' + (sub ? sub.id : '');
    if (S.key !== key) {
      Object.assign(S, { key, sub, loading: !!sub, hidden: false, busy: false, said: '', link: null, signed: null, url: '', papers: '' });
      if (sub && allowed()) load();
    }
    if (!allowed() || S.hidden) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel pr-needs'; el.id = 'subSignoff';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    if ($('ssoDays')) S.days = Number($('ssoDays').value) || 7;
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Job sheet link' + (sub ? ' for ' + esc(sub.name) : '') + '</div></div>' + bodyHtml(S)
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
  }

  async function load() {
    const key = S.key, sub = S.sub;
    // The paperwork line only where the tracker (flag subPaperwork) is in use: without it every paper reads "Missing".
    const tracked = root.NBDFlags.enabled('subPaperwork');
    if (tracked && !root.NBDSubPaperworkLogic && root.ScriptLoader) await root.ScriptLoader.load('/pro/js/sub-paperwork-logic.js?v=4').catch(() => {});
    const PW = tracked && root.NBDSubPaperworkLogic, papers = PW ? paperLine(PW.chipsFor(sub, PW.localYmd(new Date()))) : '';
    try {
      const r = await call('status', { sheet: await sheet() });
      if (S.key === key) { S.link = r.link || null; S.signed = r.signed || null; }
    } catch (e) {
      if (S.key !== key) return;
      if (/permission-denied/.test(String(e && e.code))) S.hidden = true;   // a teammate's customer: theirs to hand out
      else S.said = why(e);
    }
    if (S.key === key) { S.papers = papers; S.loading = false; render(); }
  }

  async function run(work) {
    if (S.busy || !S.sub || !allowed()) return;
    const key = S.key;
    S.busy = true; S.said = ''; render();
    try { await work(() => S.key === key); } catch (e) { if (S.key === key) S.said = why(e); }
    if (S.key === key) { S.busy = false; render(); }
  }

  async function copy() {
    const box = $('ssoUrl');
    try { await root.navigator.clipboard.writeText(S.url); if (typeof root.showToast === 'function') root.showToast('Link copied', 'success'); }
    catch (e) { if (box) { box.focus(); box.select(); } const m = doc.querySelector('#subSignoff .pr-msg'); if (m) m.textContent = 'Copy did not work. Press and hold the link to copy it.'; }
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-sso-act]');
    if (!t) return;
    const act = t.getAttribute('data-sso-act');
    if (act === 'copy') copy();
    else if (act === 'make') run(async (here) => {
      const r = await call('create', { sheet: await sheet(), days: S.days });
      if (!here()) return;
      // After the #, so the token never reaches a server log or another site.
      S.url = root.location.origin + '/pro/job-sheet#' + r.token; S.link = r.link;
    });
    else if (act === 'off') run(async (here) => {
      const ask = root.nbdConfirm || ((m) => root.confirm(m));
      if (!(await ask('Turn this link off? The sub can’t open the job sheet with it any more.'))) return;
      await call('revoke');
      if (here()) { S.url = ''; S.link = Object.assign({}, S.link, { state: 'off' }); }
    });
  });

  root.NBDSubSignoff = Object.assign({ render, _s: S }, api);
})(typeof window !== 'undefined' ? window : null);
