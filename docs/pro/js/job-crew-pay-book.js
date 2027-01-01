/**
 * job-crew-pay-book.js: crew and pay away from the customer page (flag jobCrewPay, off unless it is switched on, 2026-12-31).
 *
 *   add(byLead)   the costs a profit screen read, plus pay you still owe, so no job looks better than it is before the crew
 *                 is paid. The extra rows are for that screen's math only: they are never saved, and never counted as spent.
 *   home()        "Crew and pay" on Home: who's going tomorrow, and who went on the jobs that just ended.
 *   closed(id)    one line at the bottom of the screen when a job is moved to finished and nobody has said who went.
 *                 The move has already gone through. This asks, it never blocks.
 *
 * Read by the company owner's login only (firestore.rules companies/{id}/jobCrewPay); for anyone else add() gives back what
 * it was given. It sends nothing and moves no money. A failed read throws, so a screen says it doesn't know instead of
 * showing a profit with labor left out. Loaded by production.js. Tests: tests/job-crew-pay-home-2026-12-31.test.js.
 */
(function (root) {
  'use strict';

  const L = () => (root && root.NBDJobCrewPayLogic) || (typeof require === 'function' ? require('./job-crew-pay-logic.js') : null);
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX_ROWS = 4;
  const nice = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''; };

  /** The customer page with the question open. */
  function hrefOf(a) { return '/pro/customer.html?id=' + encodeURIComponent(a.leadId) + (a.jobId ? '&job=' + encodeURIComponent(a.jobId) : '') + '#crew-pay-' + (a.ask === 'before' ? 'plan' : 'did'); }
  /** asks = homeAsks(...), all = show every one, busy = the row being put off, said = one line for the owner */
  function homeHtml(asks, all, busy, said) {
    if (!asks.length) return said ? '<div class="pr-muted" role="status">' + esc(said) + '</div>' : '';
    const list = all ? asks : asks.slice(0, MAX_ROWS);
    return '<div class="jcp-home-title">Crew and pay</div>' + list.map((a) => {
      const after = a.ask === 'after', key = L().docIdFor(a.leadId, a.jobId);
      return '<div class="jcp-home-row"><div class="jcp-home-main"><b>' + esc(a.name) + '</b><div class="pr-muted">' + (after ? 'Who went, and what did you pay?' : 'Who’s going?') + (a.day ? (after ? ' It ended ' : a.started ? ' It started ' : ' It starts ') + esc(nice(a.day)) + '.' : '') + (a.skips ? ' You put this off ' + L().count(a.skips, 'time') + '.' : '') + '</div></div>'
        + '<div class="jcp-home-acts"><a class="btn btn-orange pr-small" href="' + esc(hrefOf(a)) + '" aria-label="Answer for ' + esc(a.name) + '">Answer</a><button type="button" class="btn btn-ghost pr-small" data-jcpb="later" data-key="' + esc(key) + '"' + (busy ? ' disabled' : '') + ' aria-label="Ask me later about ' + esc(a.name) + '">Later</button></div></div>';
    }).join('') + (asks.length > list.length ? '<button type="button" class="btn btn-ghost pr-small" data-jcpb="all">Show all ' + asks.length + '</button>' : '')
      + (said ? '<div class="pr-warn" role="status">' + esc(said) + '</div>' : '') + '<div class="pr-muted">Only the owner’s login sees this. It never holds up a job.</div>';
  }
  /** A screen that adds up by customer: pay still owed per customer, in cents. */
  function owedOf(byLead) {
    const out = {};
    Object.keys(byLead || {}).forEach((id) => { const n = byLead[id].reduce((s, e) => s + (e && e.crewPay === 'owed' ? e.amountCents : 0), 0); if (n) out[id] = n; });
    return out;
  }

  const pure = { homeHtml, hrefOf, owedOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── the page ──
  const doc = root.document, $ = (id) => doc.getElementById(id);
  const claims = () => root._userClaims || {}, uid = () => (root.auth && root.auth.currentUser && root.auth.currentUser.uid) || (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const allowed = () => {
    const r = String(claims().role || '');
    return !!(root.NBDFlags && root.NBDFlags.enabled('jobCrewPay')) && !!uid() && (tenant() === uid() ? r !== 'viewer' && r !== 'crew' : r === 'admin' || r === 'company_admin');
  };
  const NEEDS = ['/pro/css/job-crew-pay.css?v=1', '/pro/js/sub-payments-logic.js?v=2', '/pro/js/job-crew-pay-logic.js?v=1'], KEEP_MS = 20000;
  const col = (...p) => root.collection(root.db, ...p);
  const S = { key: '', at: 0, reading: null, all: false, busy: false, said: '', asks: [], bar: null };

  /**
   * Every saved answer, the roster and those customers' job ids. Kept for a few seconds, so the screens that open together read once. A login the rules
   * turn away (an admin who isn't the owner) has nothing to add; any other failure is a failure.
   */
  function read() {
    const key = uid() + '|' + tenant();
    if (S.reading && S.key === key && Date.now() - S.at < KEEP_MS) return S.reading;
    S.key = key; S.at = Date.now();
    const mine = S.reading = (async () => {
      await NEEDS.reduce((p, s) => p.then(() => root.ScriptLoader.load(s)), Promise.resolve());
      const all = async (q) => { const s = await root.getDocs(q), out = []; if (s.metadata && s.metadata.fromCache) throw Object.assign(new Error('no answer from the server'), { code: 'unavailable' }); s.forEach((d) => out.push(Object.assign({}, d.data(), { id: d.id }))); return out; };
      // Only this read says whose login it is. The same refusal on anything below is one customer who is gone, not an empty book.
      const records = await all(col('companies', tenant(), 'jobCrewPay')).catch((e) => { if (e && e.code === 'permission-denied') return []; throw e; });
      if (!records.length) return { records: [], roster: [] };
      const roster = await all(col('companies', tenant(), 'subs'));
      const J = root.NBDJobs, lacks = J ? records.filter((r) => r.jobId && !J.forLead(r.leadId).length).map((r) => r.leadId).filter((x, i, a) => a.indexOf(x) === i) : [];
      if (lacks.length > 3) await J.load(); else await Promise.all(lacks.map((id) => J.loadLead(id).catch((e) => { if (!e || e.code !== 'permission-denied') throw e; })));
      return { records: records, roster: roster };
    })().catch((e) => { if (S.reading === mine) S.reading = null; throw e; });
    return mine;
  }
  /** For a screen that adds up expenses itself: { leadId: cents still owed }. */
  async function owed(expenses) {
    const by = {};
    // No expenses at all is what a failed read looks like on some screens, and then everyone would look unpaid.
    if (!(expenses || []).length) return {};
    expenses.forEach((e) => { if (e && e.leadId && e.deleted !== true) (by[e.leadId] = by[e.leadId] || []).push(e); });
    return owedOf(await add(by));
  }
  const idsOf = (leadId) => (root.NBDJobs ? root.NBDJobs.forLead(leadId).map((j) => j.id) : []);
  async function add(byLead) {
    if (!allowed()) return byLead;
    const b = await read();
    return b.records.length ? L().withCrewRows(byLead, b.records, b.roster, idsOf) : byLead;
  }

  const pad = (n) => String(n).padStart(2, '0'), ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const now = () => { const d = new Date(); return { today: ymd(d), hour: d.getHours() }; };
  function ymdOf(v) { const d = !v ? null : typeof v.toDate === 'function' ? v.toDate() : new Date(typeof v.seconds === 'number' ? v.seconds * 1000 : v); return d && !isNaN(d.getTime()) ? ymd(d) : ''; }
  /** One of the customer's jobs, as the rules want it. */
  function jobFrom(l) {
    const P = root.NBDProductionLogic, r = P && P.jobRange ? P.jobRange(l) : null, raw = l._stageKey || l.stage || '';
    const who = [l.firstName, l.lastName].filter(Boolean).join(' ') || l.name || String(l.address || '').split(',')[0] || 'Customer';
    return {
      leadId: l.id, jobId: l._jobId || l.activeJobId || null, name: who + (l._jobId && l._jobTitle ? ', ' + l._jobTitle : ''), stage: typeof root.normalizeStage === 'function' ? root.normalizeStage(raw) : raw,
      lost: String(l._stageRole || l.stageRole || '') === 'lost' || String(raw).toLowerCase() === 'lost', start: r ? r.start : '', end: r ? r.end : '', doneYmd: ymdOf(l.stageStartedAt),
    };
  }
  const jobs = () => { const leads = (root._leads || []).filter((l) => l && l.id && l.deleted !== true && !l.isProspect); return (root.NBDJobs ? root.NBDJobs.recordsFor(leads) : leads).map(jobFrom); };

  // ── Home ──
  function paintHome() {
    const plan = $('todayPlan');
    let el = $('jcpHome');
    if (!plan || !plan.parentNode) return;
    const h = homeHtml(S.asks, S.all, S.busy, S.said);
    if (!h) { if (el) el.hidden = true; return; }
    if (!el) { el = doc.createElement('section'); el.id = 'jcpHome'; el.setAttribute('aria-label', 'Crew and pay'); const after = $('prNeedsWeek') || plan; after.parentNode.insertBefore(el, after.nextSibling); }
    el.hidden = false;
    // Home repaints often: leave the buttons alone unless something changed, so a finger or the keyboard isn't left behind.
    if (el.__h !== h) { el.__h = h; el.innerHTML = h; }
  }
  async function home() {
    if (!allowed() || root._leadsLoaded === false || !Array.isArray(root._leads)) return;
    try { const b = await read(); S.asks = L().homeAsks(jobs(), b.records, idsOf, now()); } catch (e) { console.warn('[job-crew-pay] Home asks not read:', e && (e.code || e.message)); return; }
    paintHome();
  }
  async function later(key) {
    const a = S.asks.find((x) => L().docIdFor(x.leadId, x.jobId) === key);
    if (!a || S.busy) return;
    if (root.navigator && root.navigator.onLine === false) { S.said = 'There’s no signal right now, so nothing was saved. Try again when you have one.'; paintHome(); return; }
    S.busy = true; S.said = ''; paintHome();
    try {
      S.reading = null;
      const b = await read(), rec = L().pick(b.records.filter((r) => r.leadId === a.leadId), a.jobId, idsOf(a.leadId)), d = new Date(); d.setDate(d.getDate() + 1);
      const next = L().next(rec, { askOn: ymd(d) }, { uid: uid(), now: Date.now(), leadId: a.leadId, jobId: rec ? rec.jobId : a.jobId });
      await root.setDoc(root.doc(col('companies', tenant(), 'jobCrewPay'), rec ? rec.id : key), Object.assign({ createdAt: (rec && rec.createdAt) || root.serverTimestamp(), createdBy: (rec && rec.createdBy) || uid() }, next, { updatedAt: root.serverTimestamp(), updatedBy: uid() }));
      S.reading = null;
      if (typeof root.showToast === 'function') root.showToast('OK. It asks again tomorrow.', 'info');
    } catch (e) { console.warn('[job-crew-pay] not put off:', e && (e.code || e.message)); S.said = 'That didn’t save. Check your signal and try again.'; }
    S.busy = false;
    await home(); paintHome();
  }

  // ── a job just finished ──
  function dropBar() { if (S.bar) { S.bar.remove(); S.bar = null; } }
  async function closed(leadId, stage, jobId) {
    if (!allowed()) return;
    let b; try { b = await read(); } catch (e) { return; }
    const G = L(), l = (root._leads || []).find((x) => x && x.id === leadId) || (root._customerId === leadId && root._currentLead) || null;
    if (!l || G.FINISHED.indexOf(String(stage).toLowerCase()) === -1) return;
    const j = Object.assign(jobId ? jobs().find((x) => x.leadId === leadId && x.jobId === jobId) || jobFrom(Object.assign({}, l, { id: leadId, _jobId: jobId })) : jobFrom(Object.assign({}, l, { id: leadId })), { stage: stage, lost: false }), d = G.dueOf(G.pick(b.records.filter((r) => r.leadId === leadId), j.jobId, idsOf(leadId)), j, now());
    if (d.ask !== 'after' || d.later) return;
    dropBar();
    const el = S.bar = doc.createElement('div');
    el.className = 'jcp-bar'; el.setAttribute('role', 'status');
    el.innerHTML = '<span><b>' + esc(j.name) + '</b> is finished. Who went, and what did you pay?</span><span class="jcp-home-acts"><a class="btn btn-orange pr-small" data-jcpb="answer" href="' + esc(hrefOf(j)) + '">Answer</a><button type="button" class="btn btn-ghost pr-small" data-jcpb="not-now">Not now</button></span>';
    doc.body.appendChild(el);
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-jcpb]');
    if (!t || t.disabled) return;
    const a = t.getAttribute('data-jcpb');
    if (a === 'later') later(t.getAttribute('data-key'));
    else if (a === 'all') { S.all = true; paintHome(); } else if (a === 'not-now') dropBar();
    else if (a === 'answer') { dropBar(); if (root.NBDJobCrewPay && $('jobCrewPay') && !$('jobCrewPay').hidden) { ev.preventDefault(); root.NBDJobCrewPay.ask('did'); } }
  });
  // An answer or a payment was just saved on this page: read again next time.
  ['nbd:crew-pay-saved', 'nbd:sub-payment-saved'].forEach((n) => root.addEventListener(n, () => { S.reading = null; dropBar(); }));
  // The customer page's close-out list and cost panel (here and not in their own files, which every customer page loads).
  root.addEventListener('nbd:crew-pay-saved', () => {
    const c = $('closeoutPanel'), p = $('profitPanel'), id = root._customerId;
    if (c && c.__jcoCosts && !c.__jcoCosts.loading) c.__jcoCosts.at = 0;
    if (root.JobCloseout && root._currentLead) root.JobCloseout.render(root._currentLead);
    // Not while a cost is being typed in it.
    if (p && id && root.ProfitTracker && p.firstElementChild && !Array.from(p.querySelectorAll('input,textarea')).some((i) => i.value !== i.defaultValue)) root.ProfitTracker.renderCostPanel('profitPanel', id);
  });
  /** Every open figure reads again: the flags came after some were drawn. */
  const again = () => root.dispatchEvent(new CustomEvent('nbd:crew-pay-saved'));
  root.addEventListener('nbd:jobs-loaded', () => { if ($('todayPlan')) home(); });

  root.NBDCrewPayBook = Object.assign({ add, owed, home, closed, again, _s: S }, pure);
})(typeof window !== 'undefined' ? window : null);
