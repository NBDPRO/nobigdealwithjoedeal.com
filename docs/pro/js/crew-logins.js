/**
 * crew-logins.js: "Crew logins" on the customer page, under Production (flag crewLogin, off unless it is switched on;
 * plan item 4.3a, 2026-12-29). For the company's owner and admins only: the server (functions/crew-login.js) says so too.
 *
 * Invite someone by name and email, tick who may open THIS job, take someone off it, or remove them. The crew opens
 * /pro/crew and sees only the jobs it is ticked on. Nothing here texts or emails anyone: the invite is copied.
 *
 * Loaded by production.js on the customer page, only with the flag on. The top half is pure:
 * tests/crew-login-page-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { invited: 'Invited, not joined yet', expired: 'The invite ran out', active: 'Joined' };

  const inviteText = (origin, login) => 'Here is your login to see your jobs and add photos. Open ' + origin + '/pro/crew and tap "I was invited". Use this email: ' + login.email;

  /** Owner, company admin or platform admin; a solo owner has no role at all. */
  function mayManage(claims, uid) {
    const c = claims || {};
    return c.role === 'admin' || c.role === 'company_admin' || (!c.role && !!uid && (!c.companyId || c.companyId === uid));
  }

  /** s: { loading, busy, off, logins[], onJob[], name, email, phone } */
  function bodyHtml(s) {
    if (s.loading) return '<div class="pr-muted">Checking…</div>';
    const dis = s.busy ? ' disabled' : '';
    const rows = (s.logins || []).map((l) => '<div class="pr-order"><div class="pr-order-main">'
      + '<label class="pr-check"><input type="checkbox" data-crl-job="' + esc(l.id) + '"' + ((s.onJob || []).indexOf(l.id) !== -1 ? ' checked' : '') + dis + '><span>' + esc(l.name) + '</span></label>'
      + '<div class="pr-muted">' + esc(l.email) + (l.phone ? ', ' + esc(l.phone) : '') + '. ' + esc(STATUS[l.status] || '') + '.</div></div>'
      + (l.status === 'invited' ? '<button type="button" class="btn btn-ghost pr-small" data-crl-act="copy" data-id="' + esc(l.id) + '"' + dis + '>Copy invite</button>' : '')
      + (l.status === 'expired' ? '<button type="button" class="btn btn-ghost pr-small" data-crl-act="again" data-id="' + esc(l.id) + '"' + dis + '>Invite again</button>' : '')
      + '<button type="button" class="btn btn-ghost pr-small" data-crl-act="remove" data-id="' + esc(l.id) + '"' + dis + '>Remove</button></div>').join('');
    return (rows ? '<div class="pr-muted">Tick who can open this job.</div>' + rows : '<div class="pr-muted">Nobody has a crew login yet.</div>')
      + '<div class="pr-edit"><label class="pr-field">Name<input type="text" id="crlName" maxlength="60" autocomplete="off" value="' + esc(s.name) + '"></label>'
      + '<label class="pr-field">Email they sign in with<input type="email" id="crlEmail" maxlength="200" autocomplete="off" value="' + esc(s.email) + '"></label>'
      + '<label class="pr-field">Phone, for your own list<input type="tel" id="crlPhone" maxlength="40" autocomplete="off" value="' + esc(s.phone) + '"></label>'
      + '<button type="button" class="btn btn-orange pr-save" data-crl-act="invite"' + dis + '>Add crew login</button></div>'
      + '<div class="pr-muted">A crew login opens only the jobs you tick: the customer’s first name and last initial, the address, the dates, the saved crew sheet, the materials and the job photos. Never a price, a phone number, an estimate, an invoice, a claim or your notes. '
      + 'They can add photos, not change or delete them. The app sends nothing: copy the invite and send it yourself.</div>';
  }

  const api = { bodyHtml, inviteText, mayManage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || !root.document) return;

  const doc = root.document, $ = (id) => doc.getElementById(id);
  const cp = () => (root.NBDProduction && root.NBDProduction._state) || {};
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); };
  const allowed = () => !!(root.NBDFlags && root.NBDFlags.enabled('crewLogin')) && mayManage(root._userClaims, root.auth && root.auth.currentUser && root.auth.currentUser.uid);
  const S = { lead: null, loading: false, hidden: false, busy: false, said: '', logins: [], onJob: [], name: '', email: '', phone: '' };

  async function call(action, extra) {
    if (!root._functions || !root._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = root._functions || mod.getFunctions();
      root._httpsCallable = root._httpsCallable || mod.httpsCallable;
    }
    const r = await root._httpsCallable(root._functions, 'crewLogins')(Object.assign({ action, leadId: S.lead, jobId: root._focusJobId || null }, extra));
    return (r && r.data) || {};
  }
  // The server's own sentence when it said why; anything else in plain words.
  const why = (e) => (/failed-precondition|invalid-argument|resource-exhausted|not-found|unavailable/.test(String(e && e.code)) && e.message ? e.message : 'That did not go through. Check your connection and try again.');
  const keep = () => { if ($('crlName')) { S.name = $('crlName').value; S.email = $('crlEmail').value; S.phone = $('crlPhone').value; } };
  const byId = (id) => S.logins.find((l) => l.id === id) || null;

  function render() {
    const host = $('productionPanel'), c = cp();
    let el = $('crewLogins');
    if (!host || !host.parentNode || !c.lead) return;
    if (S.lead !== c.leadId) {
      Object.assign(S, { lead: c.leadId, loading: true, hidden: false, busy: false, said: '', logins: [], onJob: [], name: '', email: '', phone: '' });
      load();
    }
    if (!allowed() || S.hidden) { if (el) el.hidden = true; return; }
    if (!el) { el = doc.createElement('div'); el.className = 'panel'; el.id = 'crewLogins'; host.parentNode.insertBefore(el, host.nextSibling); }
    const at = doc.activeElement && /^crl/.test(doc.activeElement.id) ? doc.activeElement.id : '';
    keep();
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Crew logins</div></div>' + bodyHtml(S) + '<div class="pr-msg" aria-live="polite">' + esc(S.said) + '</div>';
    if (at && $(at)) $(at).focus();
  }

  async function load() {
    const lead = S.lead;
    try { const r = await call('list'); if (S.lead === lead) { S.logins = r.logins || []; S.onJob = r.onJob || []; } } catch (e) {
      if (S.lead !== lead) return;
      if (/permission-denied/.test(String(e && e.code))) S.hidden = true; else S.said = why(e);
    }
    if (S.lead === lead) { S.loading = false; render(); }
  }

  async function run(work) {
    if (S.busy || !allowed()) return;
    keep();
    const lead = S.lead;
    S.busy = true; S.said = ''; render();
    try { await work(); } catch (e) { if (S.lead === lead) S.said = why(e); }
    if (S.lead === lead) { S.busy = false; render(); }
  }

  async function copy(login) {
    const text = inviteText(root.location.origin, login);
    try { await root.navigator.clipboard.writeText(text); toast('Invite copied. Send it to them yourself.', 'success'); } catch (e) { S.said = text; }
  }
  const put = (login) => { S.logins = S.logins.filter((l) => l.id !== login.id).concat(login).sort((a, b) => a.name.localeCompare(b.name)); };

  doc.addEventListener('change', (ev) => {
    const id = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-crl-job');
    if (!id) return;
    const on = ev.target.checked;
    run(async () => { await call('assign', { loginId: id, on }); S.onJob = S.onJob.filter((x) => x !== id).concat(on ? id : []); });
  });
  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-crl-act]');
    if (!t) return;
    const act = t.getAttribute('data-crl-act'), login = byId(t.getAttribute('data-id'));
    if (act === 'copy' && login) copy(login).then(render);
    else if (act === 'invite') run(async () => {
      const r = await call('invite', { name: S.name, email: S.email, phone: S.phone });
      put(r.login); ['crlName', 'crlEmail', 'crlPhone'].forEach((k) => { if ($(k)) $(k).value = ''; });
      S.said = r.login.name + ' is on the list. Tick them for this job, then copy the invite and send it.';
    });
    else if (act === 'again' && login) run(async () => { put((await call('invite', login)).login); S.said = 'The invite works again for 30 days. Copy it and send it.'; });
    else if (act === 'remove' && login) run(async () => {
      const ask = root.nbdConfirm || ((m) => root.confirm(m));
      if (!(await ask('Remove ' + login.name + '? They can’t open any job from now on. The photos they added stay.'))) return;
      await call('remove', { loginId: login.id });
      S.logins = S.logins.filter((l) => l.id !== login.id); S.onJob = S.onJob.filter((x) => x !== login.id);
    });
  });

  root.NBDCrewLogins = Object.assign({ render, _s: S }, api);
})(typeof window !== 'undefined' ? window : null);
