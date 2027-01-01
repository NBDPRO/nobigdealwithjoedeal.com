/**
 * sub-signoff.js: "Job sheet link" on the customer page, under Production (flag subSignoff, off unless it is
 * switched on; ADD-07, 2026-12-29).
 *
 * Makes a link one sub opens with no login to read this job's sheet (the same text as "Send the job
 * sheet"), type their name and confirm they read it (docs/pro/job-sheet.html). Copy only: nothing here texts, emails
 * or shares it. The server (functions/sub-signoff.js) keeps a hash of the link, so it is shown once.
 * A sub whose liability or workers' comp certificate has ended gets no link until a current one is on file (the server
 * says so, and refuses too). Papers missing, asked for or ending soon are a warning here and nothing else.
 * The saved sheet is shown above the button, because typed scope and access notes can carry private details. The link is
 * only for the job on the customer's card: that is the job the sheet, the sub and the orders belong to.
 *
 * Loaded by production.js on the customer page, only with the flag on. The top half is pure:
 * tests/sub-signoff-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const DAYS = [[1, '1 day'], [3, '3 days'], [7, '7 days'], [14, '14 days']];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });

  const LAPSED = 'Sub insurance has ended. This sub can\'t work until a current certificate is on file.';
  /** The papers this sub is short of, as one line ('' = none). chips = NBDSubPaperworkLogic.chipsFor. Ended insurance is LAPSED's. */
  function paperLine(chips) {
    const bad = (chips || []).filter((c) => c && c.rank > 0 && !(c.state === 'expired' && c.label !== 'License')).map((c) => c.label + ': ' + c.text);
    return bad.length ? 'Sub paperwork to sort out. ' + bad.join('. ') + '. Check with your insurance agent before they work.' : '';
  }

  const OTHER_JOB = 'This job sheet is for the job on the customer\'s card. Open that job to make a link.';
  const NO_ORDERS = 'The material orders did not load, so this job sheet may be missing materials. Reload the page before you make a link.';

  const STOPPED = 'This link is stopped while the sub\'s insurance has ended.';

  /** The panel's inside. s: { sub, loading, busy, link, signed, url, days, papers, sheet, access, otherJob, noOrders, lapsed } */
  function bodyHtml(s) {
    if (!s.sub) return '<div class="pr-muted">Pick a sub for this job first.</div>';
    if (s.loading) return '<div class="pr-muted">Checking…</div>';
    const off = s.busy ? ' disabled' : '', on = !!(s.link && s.link.state === 'on');
    let h = (s.lapsed ? '<div class="pr-warn">' + esc(LAPSED) + '</div>' : '') + (s.papers ? '<div class="pr-warn">' + esc(s.papers) + '</div>' : '');
    if (s.signed) {
      h += '<div>✓ ' + esc(s.signed.name) + ' confirmed they read the job sheet on ' + esc(when(s.signed.at)) + '.</div>'
        + (s.otherJob || s.signed.changed === false ? '' : '<div class="pr-warn">' + (s.signed.changed ? 'The job sheet has changed since then. Make a new link if they need to read it again.'
          : 'Today’s job sheet could not be compared with the one they read. Check both before they start.') + '</div>');
    }
    if (s.lapsed && on) {
      h += '<div class="pr-muted">' + esc(STOPPED) + '</div>';
    } else if (s.url && !s.lapsed) {
      h += '<div class="pr-edit"><label class="pr-field pr-field-wide">The link<input type="text" id="ssoUrl" readonly value="' + esc(s.url) + '"></label>'
        + '<button type="button" class="btn btn-orange pr-save" data-sso-act="copy">Copy link</button>'
        + '<div class="pr-muted">Copy it now and send it to the sub yourself. The app does not send it, and cannot show it again after you leave this page.</div></div>';
    } else if (s.link) {
      h += '<div class="pr-muted">' + (on ? 'A link is on until ' + esc(when(s.link.expiresAt)) + (s.signed ? '.' : '. Not confirmed yet.') : s.link.state === 'off' ? 'The last link is turned off.' : 'The last link has run out.') + '</div>';
    }
    const turnOff = on ? '<button type="button" class="btn btn-ghost pr-small" data-sso-act="off"' + off + '>Turn it off</button>' : '';
    if (s.lapsed) return h + (turnOff ? '<div class="pr-row">' + turnOff + '</div>' : '');
    if (s.otherJob) return h + '<div class="pr-warn">' + esc(OTHER_JOB) + '</div>' + (turnOff ? '<div class="pr-row">' + turnOff + '</div>' : '');
    if (s.sheet) h += '<pre class="pr-sheet" tabindex="0" aria-label="The saved job sheet">' + esc(s.sheet) + '</pre>';
    if (s.access) h += '<div class="pr-warn">This job sheet includes the saved access notes. Check them for gate codes and homeowner contact details before you make the link.</div>';
    if (s.noOrders) return h + '<div class="pr-warn">' + esc(NO_ORDERS) + '</div>' + (turnOff ? '<div class="pr-row">' + turnOff + '</div>' : '');
    h += '<div class="pr-row"><label class="pr-field">Works for<select id="ssoDays">' + DAYS.map((d) => '<option value="' + d[0] + '"' + (d[0] === (s.days || 7) ? ' selected' : '') + '>' + d[1] + '</option>').join('') + '</select></label>'
      + '<button type="button" class="btn ' + (on ? 'btn-ghost' : 'btn-orange') + ' pr-small" data-sso-act="make"' + off + '>' + (on ? 'Make a new link' : 'Make a link') + '</button>'
      + turnOff + '</div>';
    return h + '<div class="pr-muted">' + (on ? 'A new link turns this one off. ' : '') + 'The sub sees your company name, their name on your roster, and the job sheet as it read when the link was made. '
      + 'The app leaves out saved prices, but typed scope and access notes can still include money amounts, homeowner contact details or gate codes. '
      + 'Read the saved job sheet before making the link. The sub types their name to say they read it.</div>';
  }

  const api = { paperLine, bodyHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  const doc = root.document, $ = (id) => doc.getElementById(id);
  const P = () => root.NBDProduction, cp = () => (P() && P()._state) || {};
  const allowed = () => !!(root.NBDFlags && root.NBDFlags.enabled('subSignoff')) && (root._userClaims || {}).role !== 'viewer';
  const S = { key: '', sub: null, loading: false, hidden: false, busy: false, said: '', link: null, signed: null, url: '', days: 7, papers: '', sheet: '', access: false, otherJob: false, noOrders: false, lapsed: false, at: 0, failed: false };
  let seen = 0;   // the newest status asked for; an older answer is dropped

  async function call(action, extra) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = root._functions || mod.getFunctions();
      root._httpsCallable = root._httpsCallable || mod.httpsCallable;
    }
    const c = cp(), r = await root._httpsCallable(root._functions, 'subSignoffLink')(Object.assign({ action, leadId: c.leadId, jobId: openJob(), subId: S.sub.id }, extra));
    return (r && r.data) || {};
  }
  const jobOnCard = () => (typeof cp().lead.activeJobId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(cp().lead.activeJobId) ? cp().lead.activeJobId : 'j1');
  // The address names the open job before the job list has loaded (customer-jobs.js sets _focusJobId after it).
  const openJob = () => root._focusJobId || new URLSearchParams(root.location.search || '').get('job') || null;
  const isOtherJob = () => !!openJob() && openJob() !== jobOnCard();
  const sheet = () => P().jobSheetText(cp().lead, cp().orders);
  // The server's own sentence when it said why; anything else in plain words.
  const why = (e) => (/failed-precondition|invalid-argument|resource-exhausted/.test(String(e && e.code)) && e.message ? e.message : 'That did not go through. Check your connection and try again.');

  /** Production drew again: the sub, the sheet or the job may be another one, so ask the server again too. */
  function render() { paint(); if (S.sub && allowed() && !S.busy) load(); }

  function paint() {
    const host = $('productionPanel'), c = cp();
    let el = $('subSignoff');
    if (!host || !host.parentNode || !c.lead) return;
    const sub = P().subById(c.lead.subId), key = c.leadId + '/' + (openJob() || '') + '/' + (sub ? sub.id : '');
    if (S.key !== key) {
      Object.assign(S, { key, sub, loading: !!sub, hidden: false, busy: false, said: '', link: null, signed: null, url: '', papers: '', sheet: '', access: false, lapsed: false, at: 0, failed: false });
    }
    if (!allowed() || S.hidden) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel pr-needs'; el.id = 'subSignoff';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    if (S.sub !== sub) { S.sub = sub; S.at = 0; }   // the roster was read again: their papers may have changed
    S.otherJob = isOtherJob(); S.noOrders = !!(c.orders && c.orders.failed);
    if ($('ssoDays')) S.days = Number($('ssoDays').value) || 7;
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Job sheet link' + (sub ? ' for ' + esc(sub.name) : '') + '</div></div>' + bodyHtml(S)
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
  }

  async function load() {
    const key = S.key, sub = S.sub, mine = ++seen;
    // The paperwork line only where the tracker (flag subPaperwork) is in use: without it every paper reads "Missing".
    const tracked = root.NBDFlags.enabled('subPaperwork');
    if (tracked && !root.NBDSubPaperworkLogic && root.ScriptLoader) await root.ScriptLoader.load('/pro/js/sub-paperwork-logic.js?v=4').catch(() => {});
    const PW = tracked && root.NBDSubPaperworkLogic, papers = PW ? paperLine(PW.chipsFor(sub, PW.localYmd(new Date()))) : '';
    try {
      const text = await sheet();
      if (S.key !== key || mine !== seen) return;
      if (S.at && text === S.sheet && Date.now() - S.at < 5000) { show(text); paint(); return; }   // only the strip was tapped
      const r = await call('status', { sheet: S.noOrders ? '' : text });
      if (S.key !== key || mine !== seen) return;
      if (S.failed) { S.failed = false; S.said = ''; }
      S.at = Date.now(); S.lapsed = r.lapsed === true; S.link = r.link || null; S.signed = r.signed || null; show(text);
    } catch (e) {
      if (S.key !== key || mine !== seen) return;
      if (/permission-denied/.test(String(e && e.code))) S.hidden = true;   // a teammate's customer: theirs to hand out
      else { S.failed = true; S.said = why(e); }
    }
    S.papers = papers; S.loading = false; paint();
  }

  /** The sheet above the button, and whether the saved access notes are in it. */
  function show(text) { S.sheet = text; S.access = !!String(cp().lead.accessNotes || '').trim(); }

  async function run(work) {
    if (S.busy || !S.sub || !allowed()) return;
    const key = S.key;
    seen++;   // a status still on its way would undo this
    S.busy = true; S.said = ''; paint();
    try { await work(() => S.key === key); } catch (e) { if (S.key === key) S.said = why(e); }
    if (S.key === key) { S.busy = false; paint(); }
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
      const text = await sheet();
      // Only what is on the screen goes out: a sheet edited since is shown first.
      if (text !== S.sheet) { if (here()) { show(text); S.said = 'The job sheet changed. Read it again, then make the link.'; } return; }
      const r = await call('create', { sheet: text, days: S.days });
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
