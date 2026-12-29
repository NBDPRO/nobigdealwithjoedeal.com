/**
 * commissions.js: Settings > Profile > Commissions (flag jobCommissions, off; 2026-12-29).
 *
 * The owner sets how each person is paid, opens a finished job's profit sheet, approves it, and writes down what was
 * paid. Everybody else sees their own statement by month. Every figure and every check is the server's
 * (functions/job-commissions.js): a rep's login is only ever sent its own lines, so there is nothing here to hide.
 * "Paid" is a note. Nothing on this screen moves money.
 *
 * Loaded by dark-features.js only with the flag on. The top half is pure: tests/job-commissions-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => (c == null ? 'Not known' : (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const day = (at) => (at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
  const monthText = (m) => (m ? new Date(m + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : '');
  const BASIS = { profit: 'Percent of job profit', contract: 'Percent of the contract', flat: 'Flat amount' };
  /** "12.5" → 1250, "1,000" → 100000. A third decimal, a minus or a word → null. */
  function hundredths(v) {
    const m = /^\s*\$?\s*(\d[\d,]*)(?:\.(\d{0,2}))?\s*%?\s*$/.exec(String(v == null ? '' : v));
    return m ? Number(m[1].replace(/,/g, '')) * 100 + Number(((m[2] || '') + '00').slice(0, 2)) : null;
  }
  const rateText = (p) => (!p ? 'No plan yet' : p.basis === 'flat' ? money(p.flatCents) + ' a job' : p.bp / 100 + '% of ' + (p.basis === 'profit' ? 'job profit' : 'the contract'));

  const btn = (act, label, o) => '<button type="button" class="btn ' + ((o && o.main) ? 'btn-orange' : 'btn-ghost') + '" data-cm="' + act + '"' + ((o && o.id != null) ? ' data-id="' + esc(o.id) + '"' : '') + ((o && o.line) ? ' data-line="' + esc(o.line) + '"' : '') + ((o && o.off) ? ' disabled' : '') + ((o && o.on != null) ? ' aria-pressed="' + !!o.on + '"' : '') + '>' + esc(label) + '</button>';
  const monthPick = (v) => (v.months.length ? '<label class="cm-field">Month<select class="ui-input-lg" data-cm-f="month">' + v.months.map((m) => '<option value="' + esc(m) + '"' + (m === v.month ? ' selected' : '') + '>' + esc(monthText(m)) + '</option>').join('') + '</select></label>' : '');
  const none = (t) => '<p class="cm-sub">' + esc(t) + '</p>';

  /** One rep's month. v = what the server sent this login. */
  function mineHtml(v) {
    if (!v.lines.length) return none('Nothing yet. A job shows here once it is finished and approved.');
    return monthPick(v) + '<div class="cm-top"><span>This month<b>' + money(v.totalCents) + '</b></span><span>Not paid yet<b>' + money(v.unpaidCents) + '</b></span></div><ul class="cm-list">' + v.lines.map((l) =>
      '<li><span><b>' + esc(l.job) + '</b><small>' + esc([l.basis, l.rate, l.share && 'your share ' + l.share].filter(Boolean).join(' · ')) + '</small><small>' + (l.paid ? 'Paid ' + esc(day(l.paidAtMs)) : 'Not paid yet') + '</small></span><b class="cm-amt">' + money(l.amountCents) + '</b></li>').join('') + '</ul>';
  }
  function changedNote(j) {
    if (j.unread) return '<p class="cm-warn">Today\'s figures for ' + esc(j.job) + ' could not be read, so changes can\'t be checked.</p>';
    if (!j.changed) return '';
    const over = j.people.filter((p) => p.overCents > 0).map((p) => p.name + ' was paid ' + money(p.overCents) + ' more than it supports now. Nothing is taken back.');
    return '<p class="cm-warn">Changed since approved: ' + esc(j.job) + '. The lines stay as they are until you approve the job again. ' + esc(over.join(' ')) + '</p>';
  }
  function statementHtml(v, busy) {
    if (!v.jobs.length) return none('No job is approved yet. Open Approve a job to start.');
    const by = {};
    v.jobs.forEach((j) => j.lines.forEach((l) => { (by[l.uid] = by[l.uid] || { name: l.name, lines: [] }).lines.push(l); }));
    return monthPick(v) + v.jobs.map(changedNote).join('') + Object.keys(by).map((k) => {
      const p = by[k], sum = (f) => p.lines.filter(f).reduce((s, l) => s + l.amountCents, 0);
      return '<h4 class="cm-h">' + esc(p.name) + '<span>' + money(sum(() => true)) + ', ' + money(sum((l) => !l.paid)) + ' not paid</span></h4><ul class="cm-list">' + p.lines.map((l) =>
        '<li><span><b>' + esc(l.job) + '</b><small>' + esc(rateText(l) + (l.shareBp === 10000 ? '' : ', ' + l.shareBp / 100 + '% share') + (l.rest ? ', added after an earlier payment' : '')) + '</small><small>' + (l.paid ? 'Paid ' + esc(day(l.paidAtMs)) : 'Not paid') + '</small></span><b class="cm-amt">' + money(l.amountCents) + '</b>'
        + (l.amountCents > 0 ? btn(l.paid ? 'unpay' : 'pay', l.paid ? 'Undo' : 'Mark paid', { id: l.leadId, line: l.id, off: busy }) : '') + btn('job', 'Job', { id: l.leadId }) + '</li>').join('') + '</ul>';
    }).join('') + none('Marking a line paid is a note for your records. NBD Pro does not send any money.');
  }
  function peopleHtml(S) {
    return none('A plan is used the next time you approve a job. Jobs already approved keep the plan they had.') + '<ul class="cm-list">' + S.people.map((p) => {
      const e = S.edit === p.uid, x = p.plan || { basis: 'profit' };
      return '<li><span><b>' + esc(p.name) + '</b><small>' + esc(rateText(p.plan)) + '</small>' + (p.canvasser ? '<small class="cm-warn">Also earns a canvasser share of money collected. A plan here comes on top of it.</small>' : '') + '</span>' + (e ? '' : btn('edit', p.plan ? 'Change' : 'Set a plan', { id: p.uid }))
        + (e ? '<div class="cm-form"><label class="cm-field">Paid by<select class="ui-input-lg" id="cmBasis">' + Object.keys(BASIS).map((b) => '<option value="' + b + '"' + (b === x.basis ? ' selected' : '') + '>' + BASIS[b] + '</option>').join('') + '</select></label><label class="cm-field">Percent, or dollars for a flat amount<input class="ui-input-lg" id="cmRate" inputmode="decimal" value="' + esc(x.bp ? x.bp / 100 : x.flatCents ? x.flatCents / 100 : '') + '"></label></div>'
          + '<div class="cm-foot">' + (p.plan ? btn('noplan', 'Take the plan off', { id: p.uid }) : '') + btn('cancel', 'Cancel') + btn('saveplan', 'Save', { id: p.uid, main: true, off: S.busy }) + '</div>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function sheetHtml(s) {
    const r = (a, c) => '<li><span>' + a + '</span><b class="cm-amt">' + money(c) + '</b></li>';
    return '<ul class="cm-list">' + r('Approved total' + (s.taxCents ? '<small>Includes ' + money(s.taxCents) + ' of sales tax, which no commission is paid on.</small>' : ''), s.totalCents) + r('Collected so far', s.collectedCents) + r('Job costs', s.spentCents) + r('Card fees', s.feeCents) + r('<b>Profit</b>', s.profitCents) + '</ul>';
  }
  function jobHtml(S) {
    const j = S.job, s = j.sheet, a = j.approved, two = !!S.pick[1], opts = (k) => '<option value="">' + (k ? 'Nobody else' : 'Pick a person') + '</option>' + S.people.map((p) => '<option value="' + esc(p.uid) + '"' + (S.pick[k] === p.uid ? ' selected' : '') + '>' + esc(p.name + ', ' + rateText(p.plan)) + '</option>').join('');
    return '<h4 class="cm-h">' + esc(j.name) + '</h4>' + sheetHtml(s) + s.notes.map(none).join('')
      + (a ? '<p class="cm-sub">Approved ' + esc(day(a.approvedAtMs)) + '.</p>' + changedNote(a) : '')
      + (s.ready ? '<div class="cm-form"><label class="cm-field">Who earns on this job<select class="ui-input-lg" data-cm-f="p0">' + opts(0) + '</select></label><label class="cm-field">Split with<select class="ui-input-lg" data-cm-f="p1">' + opts(1) + '</select></label>'
        + (two ? '<label class="cm-field">First person\'s share, %<input class="ui-input-lg" data-cm-f="share" inputmode="decimal" value="' + esc(S.share) + '"></label>' : '') + '</div>'
        + '<div class="cm-foot">' + btn('approve', a ? 'Approve again' : 'Approve this sheet', { main: true, off: S.busy || (a && !a.changed && !S.touched) }) + '</div>' : '<p class="cm-warn">It can\'t be approved yet. ' + esc(s.why) + '</p>')
      + '<div class="cm-foot">' + btn('jobs', 'Pick another job') + '</div>';
  }
  const nameOf = (l) => String(((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || String(l.address || '').split(',')[0] || 'Customer');
  function pickHtml(S, leads) {
    const q = S.q.trim().toLowerCase(), hit = leads.filter((l) => !q || (nameOf(l) + ' ' + (l.address || '')).toLowerCase().includes(q)).slice(0, 12);
    return '<label class="cm-field">Find a finished job<input class="ui-input-lg" data-cm-f="q" value="' + esc(S.q) + '" autocomplete="off"></label><ul class="cm-list" id="cmHits">' + hits(hit) + '</ul>';
  }
  const hits = (list) => (list.length ? list.map((l) => '<li><span><b>' + esc(nameOf(l)) + '</b><small>' + esc(l.address || '') + '</small></span>' + btn('job', 'Open', { id: l.id }) + '</li>').join('') : '<li>' + none('No finished job by that name.') + '</li>');
  function html(S, leads) {
    const msg = '<div class="cm-warn" role="alert">' + esc(S.msg) + '</div>';
    if (!S.owner) return (S.mine ? mineHtml(S.mine) : none(S.msg ? '' : 'Loading…')) + msg;
    const tab = (k, t) => btn('tab', t, { id: k, on: S.tab === k });
    const body = S.tab === 'statement' ? (S.statement ? statementHtml(S.statement, S.busy) : none('Loading…')) : !S.people ? none('Loading…') : S.tab === 'people' ? peopleHtml(S) : S.job ? jobHtml(S) : pickHtml(S, leads || []);
    return '<div class="cm-tabs">' + tab('statement', 'Statement') + tab('approve', 'Approve a job') + tab('people', 'People') + '</div>' + body + msg;
  }

  const api = { hundredths, html, mineHtml, statementHtml, rateText };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (!root || !root.document || root.NBDCommissions) return;

  const doc = root.document;
  var FLAG = 'jobCommissions';
  let S = null;
  const claims = () => root._userClaims || {};
  // Which screen to ask for. The server decides again, and refuses anybody who is not the company's owner.
  const ownerish = () => { const c = claims(), me = root._user && root._user.uid; return !c.companyId || c.companyId === me ? !c.role || c.role === 'company_admin' || c.role === 'admin' : c.role === 'company_admin'; };
  const finished = () => (root._leads || []).filter((l) => l && l.id && l.deleted !== true && (root.NBDNumbers ? root.NBDNumbers.roleOf(l) : l.stageRole) === 'won').sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const draw = () => { const el = doc.getElementById('cmBody'); if (el && S) el.innerHTML = html(S, S.owner && S.tab === 'approve' && !S.job ? finished() : null); };
  async function call(data) {
    const st = S;
    st.busy = true; st.msg = '';
    try {
      if (!(root._functions && root._httpsCallable)) {
        const mod = await (root.__importFunctions ? root.__importFunctions() : import('/assets/vendor/firebase/10.12.2/firebase-functions.js'));
        root._functions = root._functions || mod.getFunctions();
        root._httpsCallable = root._httpsCallable || mod.httpsCallable;
      }
      return (await root._httpsCallable(root._functions, 'jobCommissions')(data)).data;
    } catch (e) { st.msg = e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through. Try again in a minute.'; st.code = e && e.code; return null; }
    finally { st.busy = false; }
  }
  async function load() {
    const st = S;
    if (!st.owner) st.mine = await call({ action: 'mine', month: st.month });
    else if (st.tab === 'statement') st.statement = await call({ action: 'statement', month: st.month }) || st.statement;
    else if (!st.people) { const r = await call({ action: 'people' }); st.people = r && r.people; }
    // A company admin who is not the owner gets their own statement instead.
    if (S === st && st.owner && /permission-denied/.test(String(st.code || ''))) { st.owner = false; st.code = ''; return load(); }
    if (S === st) draw();
  }
  function showJob(r) {
    S.job = r; S.tab = 'approve'; S.touched = false;
    const p = (r.approved && r.approved.people) || [], lead = (root._leads || []).find((l) => l.id === r.leadId) || {};
    S.pick = [p[0] ? p[0].uid : (S.people || []).some((x) => x.uid === lead.userId) ? lead.userId : '', p[1] ? p[1].uid : ''];
    S.share = String(p[1] ? p[0].shareBp / 100 : 50);
  }
  async function act(a, id, line) {
    const st = S;
    if (a === 'close') { close(); return; }
    if (st.busy) return;
    if (a === 'tab') { st.tab = id; st.job = null; st.edit = null; st.msg = ''; draw(); load(); return; }
    if (a === 'edit') { st.edit = id; draw(); return; }
    if (a === 'cancel') { st.edit = null; st.msg = ''; draw(); return; }
    if (a === 'jobs') { st.job = null; st.msg = ''; draw(); return; }
    let r = null;
    if (a === 'saveplan' || a === 'noplan') {
      const basis = doc.getElementById('cmBasis').value, n = hundredths(doc.getElementById('cmRate').value), plan = a === 'noplan' ? null : basis === 'flat' ? { basis, flatCents: n } : { basis, bp: n };
      r = await call({ action: 'plan', uid: id, plan });
      if (r) { st.edit = null; st.people = null; draw(); await load(); return; }
    } else if (a === 'job') {
      if (!st.people) { const p = await call({ action: 'people' }); st.people = p && p.people; }
      r = st.people && await call({ action: 'job', leadId: id });
      if (r && S === st) showJob(r);
    } else if (a === 'approve') {
      const share = st.pick[1] ? hundredths(st.share) : 10000, people = [{ uid: st.pick[0], shareBp: share }].concat(st.pick[1] ? [{ uid: st.pick[1], shareBp: 10000 - share }] : []);
      r = await call({ action: 'approve', leadId: st.job.leadId, sig: st.job.sheet.sig, people });
      if (r && S === st) { showJob(r); st.statement = null; }
    } else if (a === 'pay' || a === 'unpay') {
      r = await call({ action: 'paid', leadId: id, lineId: line, paid: a === 'pay' });
      if (r) { await load(); return; }
    }
    if (S === st) draw();
  }
  function open() {
    if (!root._user || doc.getElementById('cmOverlay')) return;
    S = { owner: ownerish(), tab: 'statement', month: '', mine: null, statement: null, people: null, job: null, pick: ['', ''], share: '50', q: '', edit: null, msg: '', busy: false };
    const ov = doc.createElement('div');
    ov.id = 'cmOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal cm-modal"><button type="button" class="modal-close" data-cm="close" title="Close" aria-label="Close">✕</button><h3 class="cm-title">Commissions</h3><div id="cmBody"></div></div>';
    doc.body.appendChild(ov);
    ov.addEventListener('click', (ev) => { const t = ev.target.closest && ev.target.closest('[data-cm]'); if (t && S) act(t.dataset.cm, t.dataset.id, t.dataset.line); });
    ov.addEventListener('input', (ev) => {
      const f = ev.target.dataset && ev.target.dataset.cmF;
      if (f === 'q') { S.q = ev.target.value; const q = S.q.trim().toLowerCase(), el = doc.getElementById('cmHits'); if (el) el.innerHTML = hits(finished().filter((l) => (nameOf(l) + ' ' + (l.address || '')).toLowerCase().includes(q)).slice(0, 12)); }
      else if (f === 'share') { S.share = ev.target.value; }
    });
    ov.addEventListener('change', (ev) => {
      const f = ev.target.dataset && ev.target.dataset.cmF;
      if (f === 'month') { S.month = ev.target.value; load(); } else if (f === 'p0' || f === 'p1') { S.pick[Number(f[1])] = ev.target.value; S.touched = true; draw(); } else if (f === 'share') { S.touched = true; draw(); }
    });
    if (root.nbdModal) root.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
    draw(); load();
  }
  function teardown() { const ov = doc.getElementById('cmOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = doc.getElementById('cmOverlay'); if (ov && root.nbdModal) root.nbdModal.close(ov); teardown(); }

  function card() {
    const host = doc.getElementById('stab-panel-profile');
    if (!host || doc.getElementById('cmCard') || claims().role === 'viewer' || !(root.NBDFlags && root.NBDFlags.enabled(FLAG))) return;
    const el = doc.createElement('div');
    el.id = 'cmCard'; el.className = 'panel mb-md';
    el.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">Finished jobs</div><div class="panel-title">Commissions</div></div></div><div class="panel-body"><button type="button" class="btn btn-ghost">Open commissions</button></div>';
    el.querySelector('button').addEventListener('click', open);
    host.appendChild(el);
  }
  root.NBDCommissions = Object.assign({ open }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/commissions.css?v=1');
  card();
  root.addEventListener('nbd:flags-loaded', card);
})(typeof window !== 'undefined' ? window : null);
