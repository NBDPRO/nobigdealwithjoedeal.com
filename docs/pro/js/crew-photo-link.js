/**
 * crew-photo-link.js: "Crew photo link" on the customer page, under Production (flag crewPhotoLink, off
 * unless it is switched on; plan item 4.3b, 2026-12-29).
 *
 * Makes a link that lets a crew add photos to this one job with no login (docs/pro/crew-photos.html).
 * Copy only: nothing here texts, emails or shares it. The server (functions/crew-photo-link.js) keeps only a
 * hash of the link, so it is shown once, right after it is made; a lost link is replaced, not looked up.
 *
 * Loaded by production.js on the customer page, only with the flag on. The top half is pure:
 * tests/crew-photo-link-page-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const DAYS = [[1, '1 day'], [7, '7 days'], [14, '14 days'], [30, '30 days']];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const photos = (n) => (n || 0) + ' photo' + (n === 1 ? '' : 's');

  /** One line on the link as it stands now. */
  function statusLine(link) {
    const who = link.crewName || 'the crew', n = photos(link.photoCount);
    if (link.state === 'on') {
      return 'On for ' + who + ' until ' + new Date(link.expiresAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '. '
        + n + ' so far' + (link.lastUploadAt ? ', the last on ' + day(link.lastUploadAt) : '') + '.';
    }
    return 'The last link, for ' + who + ', ' + (link.state === 'off' ? 'is turned off' : 'ran out' + (link.expiresAt ? ' ' + day(link.expiresAt) : '')) + '. It took ' + n + '.';
  }

  /** The panel's inside. s: { loading, busy, said, link, url, making, crew, days, subs[] } */
  function bodyHtml(s) {
    if (s.loading) return '<div class="pr-muted">Checking…</div>';
    const off = s.busy ? ' disabled' : '', on = !!(s.link && s.link.state === 'on');
    let h = s.link ? '<div class="cpl-line">' + esc(statusLine(s.link)) + '</div>' : '';
    if (s.url) {
      h += '<div class="pr-edit"><label class="pr-field pr-field-wide">The link<input type="text" id="cplUrl" readonly value="' + esc(s.url) + '"></label>'
        + '<button type="button" class="btn btn-orange pr-save" data-cpl-act="copy">Copy link</button>'
        + '<div class="pr-muted">Copy it now and send it to the crew yourself. The app does not send it, and cannot show it again after you leave this page. Lost it? Make a new one.</div></div>';
    }
    if (!on || s.making) {
      h += '<div class="pr-edit"><label class="pr-field">Crew or sub<input type="text" id="cplCrew" maxlength="60" list="cplSubs" autocomplete="off" value="' + esc(s.crew) + '"></label>'
        + '<datalist id="cplSubs">' + (s.subs || []).map((n) => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>'
        + '<label class="pr-field">Works for<select id="cplDays">' + DAYS.map((d) => '<option value="' + d[0] + '"' + (d[0] === (s.days || 14) ? ' selected' : '') + '>' + d[1] + '</option>').join('') + '</select></label>'
        + '<button type="button" class="btn btn-orange pr-save" data-cpl-act="make"' + off + '>' + (on ? 'Make a new link' : 'Make a link') + '</button>'
        + (on ? '<button type="button" class="btn btn-ghost pr-small" data-cpl-act="cancel">Keep this one</button><div class="pr-muted">The link that is on now stops working.</div>' : '')
        + '</div>';
    } else {
      h += '<div class="pr-row cpl-row"><button type="button" class="btn btn-ghost pr-small" data-cpl-act="new"' + off + '>Make a new one</button>'
        + '<button type="button" class="btn btn-ghost pr-small" data-cpl-act="off"' + off + '>Turn it off</button></div>';
    }
    return h + '<div class="pr-muted">Whoever has the link can add photos to this job and nothing else. They see your company name and the street, never the customer’s name, phone, prices or your other photos. '
      + 'It also stops when the job closes. New photos are not shared with the homeowner.</div>';
  }

  const api = { statusLine, bodyHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  const doc = root.document, $ = (id) => doc.getElementById(id);
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); };
  const allowed = () => !!(root.NBDFlags && root.NBDFlags.enabled('crewPhotoLink')) && (root._userClaims || {}).role !== 'viewer';
  const S = { lead: null, loading: false, hidden: false, busy: false, said: '', link: null, url: '', making: false, crew: '', days: 14 };

  async function call(action, extra) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = root._functions || mod.getFunctions();
      root._httpsCallable = root._httpsCallable || mod.httpsCallable;
    }
    const r = await root._httpsCallable(root._functions, 'crewPhotoLink')(Object.assign({ action, leadId: S.lead, jobId: root._focusJobId || null }, extra));
    return (r && r.data) || {};
  }
  // The server's own sentence when it said why; anything else in plain words.
  const why = (e) => (/failed-precondition|invalid-argument|resource-exhausted/.test(String(e && e.code)) && e.message ? e.message : 'That did not go through. Check your connection and try again.');

  /** What is typed survives a repaint. */
  function keep() { if ($('cplCrew')) { S.crew = $('cplCrew').value; S.days = Number($('cplDays').value) || 14; } }

  function render() {
    const host = $('productionPanel'), c = cp();
    let el = $('crewPhotoLink');
    if (!host || !host.parentNode || !c.lead) return;
    if (S.lead !== c.leadId) {
      Object.assign(S, { lead: c.leadId, loading: true, hidden: false, busy: false, said: '', link: null, url: '', making: false, crew: c.lead.crew || '', days: 14 });
      load();
    }
    if (!allowed() || S.hidden) { if (el) el.hidden = true; return; }
    if (!el) {
      el = doc.createElement('div'); el.className = 'panel'; el.id = 'crewPhotoLink';
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    const typing = doc.activeElement && doc.activeElement.id === 'cplCrew';
    keep();
    S.subs = root.NBDProduction.subs().filter((s) => s && s.active !== false && s.name).map((s) => s.name);
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Crew photo link</div></div>' + bodyHtml(S)
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
    if (typing && $('cplCrew')) $('cplCrew').focus();
  }

  async function load() {
    const lead = S.lead;
    try {
      const r = await call('status');
      if (S.lead === lead) S.link = r.link || null;
    } catch (e) {
      if (S.lead !== lead) return;
      if (/permission-denied/.test(String(e && e.code))) S.hidden = true;   // a teammate's customer: theirs to hand out
      else S.said = why(e);
    }
    if (S.lead === lead) { S.loading = false; render(); }
  }

  async function run(work) {
    if (S.busy || !allowed()) return;
    keep();
    const lead = S.lead;
    S.busy = true; S.said = ''; render();
    try { await work(() => S.lead === lead); } catch (e) { if (S.lead === lead) S.said = why(e); }
    if (S.lead === lead) { S.busy = false; render(); }
  }

  async function copy() {
    const box = $('cplUrl');
    try { await root.navigator.clipboard.writeText(S.url); toast('Link copied', 'success'); }
    catch (e) { if (box) { box.focus(); box.select(); } S.said = 'Copy did not work. Press and hold the link to copy it.'; const m = doc.querySelector('#crewPhotoLink .pr-msg'); if (m) m.textContent = S.said; }
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-cpl-act]');
    if (!t) return;
    const act = t.getAttribute('data-cpl-act');
    if (act === 'copy') copy();
    else if (act === 'new' || act === 'cancel') { S.making = act === 'new'; S.said = ''; render(); }
    else if (act === 'make') run(async (here) => {
      const crewName = S.crew.trim();
      if (!crewName) { S.said = 'Name the crew first.'; return; }
      const r = await call('create', { crewName, days: S.days });
      if (!here()) return;
      // After the #, so the token never reaches a server log or another site.
      S.url = root.location.origin + '/pro/crew-photos#' + r.token; S.link = r.link; S.making = false;
    });
    else if (act === 'off') run(async (here) => {
      const ask = root.nbdConfirm || ((m) => root.confirm(m));
      if (!(await ask('Turn this link off? The crew can’t add photos with it any more. The photos they added stay.'))) return;
      await call('revoke');
      if (here()) { S.url = ''; S.link = Object.assign({}, S.link, { state: 'off' }); }
    });
  });

  root.NBDCrewPhotoLink = Object.assign({ render, _s: S }, api);
})(typeof window !== 'undefined' ? window : null);
