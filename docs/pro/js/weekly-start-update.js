/**
 * weekly-start-update.js: a short note for each customer who has signed and is waiting for work to
 * start (flag weeklyStartUpdate, off unless it is switched on; 2026-12-28).
 *
 * Schedule view, under "Tomorrow's installs": one row per customer nobody has written or called in
 * seven days, with the note already drafted from what the job card says (start day or week, permit,
 * materials) and Text, Email, Share and Skip this week. On Home, one line with the count.
 *
 * NOTHING SENDS BY ITSELF. The person reads the note, changes it if they like, and sends it from their
 * own phone (NBDPhoneShare, which asks the server "ok to text?" first and says yes only when it went).
 *
 * Left out, and named on the screen: anyone who asked not to be contacted, a job on hold (snoozed),
 * and a job with no way to write to them. A job whose start day has passed gets no note until the
 * day is fixed, because the note would repeat a wrong day. A job starting today or tomorrow belongs
 * to "Tomorrow's installs".
 *
 * The note says only what is on the job card. What is not known is left out, never guessed.
 *
 * Saved, only after a send or a skip: leads/{id}.startUpdate { at, by, via, facts, skippedAt }. `facts` is what
 * the last note said, so the next one can say "still" or "now".
 *
 * Loaded by dark-features.js only with the flag on. The top half is pure and require()-able:
 * tests/weekly-start-update-2026-12-28.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'weeklyStartUpdate';
  const DAY = 86400000, EVERY_DAYS = 7;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const PL = () => (root && root.NBDProductionLogic) || (typeof require === 'function' ? require('./production-logic.js') : null);
  const SW = () => (root && root.NBDScheduleWindow) || (typeof require === 'function' ? require('./schedule-window.js') : null);
  // Signed, and no work done yet.
  const WAITING = ['contract_signed', 'job_created', 'permit_pulled', 'materials_ordered', 'materials_delivered', 'crew_scheduled'];
  const stageOf = (l) => str(l && (l._stageKey || l.stage)).toLowerCase();
  const jobOf = (l) => { const j = str(l && l.activeJobId); return /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : 'j1'; };
  /** A yes in any shape a flag is stored in. */
  const yes = (v) => v === true || v === 1 || /^(true|1|yes|y|on)$/i.test(str(v));
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = typeof v === 'number' ? v : new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  const nameOf = (l) => [str(l.firstName), str(l.lastName)].filter(Boolean).join(' ') || str(l.name) || str(l.address).split(',')[0] || 'Customer';
  const firstOf = (l) => str(l.firstName).split(/\s+/)[0] || '';

  const optedOut = (l) => yes(l.doNotContact) || yes(l.dnc);
  // The cheap half of the server's own text check; the server still decides when Text is pressed.
  const canText = (l) => str(l.phone).replace(/\D/g, '').length >= 10 && !optedOut(l) && !yes(l.doNotText) && !yes(l.smsOptOut) && !yes(l.smsOptedOut) && l.tcpaConsent !== false;
  const canEmail = (l) => /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(str(l.email)) && !optedOut(l) && !yes(l.unsubscribed) && !yes(l.emailUnsubscribed);

  /** Is this customer signed and waiting for work to start? */
  function isWaiting(l) {
    if (!l || !l.id || l.deleted === true || l.isDeleted === true || l.archived === true || l.e2eTestData || l._test) return false;
    const role = l._stageRole || l.stageRole;
    return role !== 'lost' && WAITING.indexOf(stageOf(l)) !== -1;
  }

  /**
   * What the job card says today: { start, end, week, passed, permit, materials, delivery }.
   * materials: 'delivered' | 'ordered' | '' (not ordered) | null (the orders did not load).
   */
  function factsOf(lead, orders, todayYmd) {
    const l = lead || {}, w = SW(), r = PL().jobRange(l), week = w.mondayOf(str(l.scheduledWeek)) || '';
    const f = { start: r ? r.start : '', end: r && r.end !== r.start ? r.end : '', week: r ? '' : week, passed: false, permit: !!str(l.permitFiledAt) && l.permitNotRequired !== true, materials: null, delivery: '' };
    f.passed = f.start ? f.start < todayYmd : !!week && w.addDays(week, 6) < todayYmd;
    if (!orders) return f;
    // The order records win; the stage counts only when no order is on file. "Delivered" and "ordered" are said
    // only when they are true of every order that is not cancelled (Lincoln, 2026-12-28).
    const live = orders.filter((o) => o && (o.jobId || 'j1') === jobOf(l) && o.status !== 'cancelled' && !o.deleted), stage = stageOf(l);
    const placed = (o) => o.status === 'ordered' || o.status === 'delivered' || !!str(o.orderedDate);
    if (live.length ? live.every((o) => o.status === 'delivered') : stage === 'materials_delivered') f.materials = 'delivered';
    else if (live.length ? live.every(placed) : stage === 'materials_ordered') f.materials = 'ordered';
    else f.materials = '';
    // One delivery day, from orders that are placed. A day that has passed, or that lands after the start, is a
    // mistake to fix and not news.
    const on = live.filter((o) => o.status !== 'delivered').map((o) => str(o.deliveryDate)), d = on[0] || '';
    if (f.materials === 'ordered' && d && on.every((x) => x === d) && d >= todayYmd && !(f.start && d > f.start)) f.delivery = d;
    return f;
  }

  function thing(l) {
    // The trades picked on the job; before there were trades, whatever the old type fields say. Two trades = project.
    const picked = Array.isArray(l.trades) && l.trades.length ? l.trades : [l.jobType, l.subType, l.projectType];
    const t = picked.map(str).join(' ').toLowerCase(), hit = [['roof', /roof/], ['siding', /siding/], ['gutters', /gutter/]].filter((x) => x[1].test(t));
    return hit.length === 1 && !(Array.isArray(l.trades) && l.trades.length > 1) ? hit[0][0] : 'project';
  }

  /**
   * The person's name over the company name, NBD only (Joe, 2026-12-28; Lincoln, 2026-12-29): the owner signs
   * "Joe Deal", a rep signs their own name (never an email address). Another company's note carries its company name alone.
   */
  function signerOf(o) {
    if (!o.nbd) return '';
    if (o.uid && o.uid === (o.companyId || o.uid)) return 'Joe Deal';
    return /@/.test(str(o.name)) ? '' : str(o.name);
  }

  /** The note, from the facts and what the last note said. ctx: { companyName, signer }. */
  function noteText(lead, f, last, ctx) {
    const l = lead || {}, day = PL().longDate, was = last || null, what = 'your ' + thing(l), out = [];
    // A plan, never a promise: the signed contract has its own start date (Lincoln, 2026-12-28).
    const still = !!was && was.start === f.start && was.week === f.week && str(was.end) === f.end, moved = !!was && !still && !!(was.start || was.week);
    const plan = 'Y' + what.slice(1) + (/s$/.test(what) ? ' are ' : ' is ') + (moved ? 'now ' : still ? 'still ' : '') + 'planned to start ';
    if (f.start) out.push(plan + 'on ' + day(f.start) + (f.end ? ', and to finish by ' + day(f.end) : '') + '.');
    else if (f.week) out.push(plan + 'during the week of ' + day(f.week) + '. I will send you the planned day when it is set.');
    else out.push('My current schedule does not show a planned start day for ' + what + '. I will send you the planned day when it is set.');
    const news = [];
    if (f.permit && !(was && was.permit)) news.push('the permit is filed');
    if (f.materials === 'delivered' && !(was && was.materials === 'delivered')) news.push('the materials have been delivered');
    if (f.materials === 'ordered' && !(was && was.materials === 'ordered' && was.delivery === f.delivery)) news.push('the materials are ordered' + (f.delivery ? ', with delivery expected on ' + day(f.delivery) : ''));
    if (news.length) { const s = news.join(' and '); out.push(s.charAt(0).toUpperCase() + s.slice(1) + '.'); }
    if (f.start || f.week) out.push('The planned start can change because of weather, materials, permits, safety or site access. If it changes, I will let you know as soon as I can.');
    out.push('This is a scheduling update only and does not change your signed contract.');
    out.push('Questions? Just reply here.');
    const c = ctx || {}, sign = [str(c.signer), str(c.companyName)].filter(Boolean).join('\n'), first = firstOf(l);
    return 'Hi' + (first ? ' ' + first : '') + ', a quick update. ' + out.join(' ') + (sign ? '\n\n' + sign : '');
  }

  /** When someone last wrote or called, or skipped a week, or (with neither) when they signed. */
  function quietSince(l) {
    const u = l.startUpdate || {};
    const touched = Math.max(ms(u.at), ms(l.lastContactedAt)), skipped = ms(u.skippedAt);
    const signed = ms(l.contractSignedAt) || ms(l.contractFiledAt) || ms(l.closedAt) || ms(l.stageStartedAt);
    return { at: Math.max(touched, skipped) || signed, kind: skipped > touched ? 'skipped' : touched ? 'contact' : signed ? 'signed' : '' };
  }

  /**
   * The list. o: { today, now (ms), orders ([] | null when they did not load), companyName, signer }
   * → { due: [row], fix: [row], later: n, left: [{ id, name, why }] }
   */
  function build(leads, o) {
    const out = { due: [], fix: [], later: 0, left: [] }, tomorrow = SW().addDays(o.today, 1);
    (leads || []).filter(isWaiting).forEach((l) => {
      const name = nameOf(l), left = (why) => out.left.push({ id: l.id, name, why });
      if (optedOut(l)) return left('asked not to be contacted');
      const until = ms(l.snoozedUntil);
      if (until > o.now) return left('on hold until ' + new Date(until).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
      const f = factsOf(l, o.orders ? o.orders.filter((x) => x && x.leadId === l.id) : null, o.today);
      if (f.start === o.today || f.start === tomorrow) return;
      const quiet = quietSince(l), row = { id: l.id, name, address: str(l.address), facts: f, quiet, text: canText(l), email: canEmail(l) };
      if (f.passed) { out.fix.push(row); return; }
      if (quiet.at && o.now - quiet.at < EVERY_DAYS * DAY) { out.later++; return; }
      if (!row.text && !row.email) return left('no way to write to them here, so call them');
      row.note = noteText(l, f, (l.startUpdate || {}).facts, o);
      out.due.push(row);
    });
    const byQuiet = (a, b) => a.quiet.at - b.quiet.at || a.name.localeCompare(b.name);
    out.due.sort(byQuiet); out.fix.sort(byQuiet);
    return out;
  }

  const sent = (l, f, via, nowIso, uid) => ({ at: nowIso, by: uid || null, via, facts: { start: f.start, end: f.end, week: f.week, permit: f.permit, materials: f.materials || '', delivery: f.delivery }, skippedAt: null });
  const skipped = (l, nowIso) => Object.assign({ at: null, by: null, via: null, facts: null }, l.startUpdate || {}, { skippedAt: nowIso });

  const api = { FLAG, isWaiting, factsOf, signerOf, noteText, quietSince, build, sent, skipped, canText, canEmail };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDStartUpdate) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG)) && (root._userClaims || {}).role !== 'viewer';
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const uid = () => (root._user && root._user.uid) || null;
  const leadOf = (id) => (root._leads || []).find((l) => l && l.id === id);
  function company() {
    const b = typeof root._msgBrand === 'function' ? root._msgBrand() : typeof root._brand === 'function' ? root._brand() : null;
    return str(b && b.legalName);
  }
  function signer() {
    const u = root._user || {}, nbd = typeof root._isNbdPlatformTenant === 'function' && root._isNbdPlatformTenant() === true;
    return signerOf({ nbd, uid: uid(), companyId: str((root._userClaims || {}).companyId), name: u.displayName });
  }
  const S = { orders: null, asked: false, typed: {}, open: '', busy: '', said: {} };
  const list = () => build(root._leads || [], { today: ymd(new Date()), now: Date.now(), orders: S.orders, companyName: company(), signer: signer() });

  /** Material orders once per visit. They did not load? The notes leave materials out. */
  async function loadOrders() {
    const P = root.NBDProduction;
    if (S.asked || !P || typeof P.loadTenantOrders !== 'function') return;
    S.asked = true;
    const got = await P.loadTenantOrders().catch(() => null);
    S.orders = got && !(P.tenantOrdersFailed && P.tenantOrdersFailed()) ? got : null;
    render();
  }

  const short = (n) => new Date(n).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const whenOf = (f) => (f.start ? 'Starts ' + PL().shortDate(f.start) : f.week ? 'Week of ' + PL().shortDate(f.week) : 'No start day yet');
  const quietOf = (q) => ({ contact: 'last contact ' + short(q.at), signed: 'signed ' + short(q.at), skipped: 'skipped ' + short(q.at) }[q.kind] || 'no contact on file');
  /** What was typed, or the drafted note. The job card changed under a typed note? The new facts win, and it says so. */
  function noteOf(r) {
    const t = S.typed[r.id];
    if (t && t.base !== r.note) { delete S.typed[r.id]; S.said[r.id] = 'The job card changed, so this note was written again.'; }
    return S.typed[r.id] ? S.typed[r.id].text : r.note;
  }
  function rowHtml(r) {
    const btn = (act, label, cls) => '<button type="button" class="btn ' + (cls || 'btn-ghost') + ' pr-small" data-su-act="' + act + '"' + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
    const note = noteOf(r), open = S.open === r.id;
    return '<div class="pr-tom su-row" data-su-lead="' + esc(r.id) + '"><div class="su-top"><span><b>' + esc(r.name) + '</b> · ' + esc(whenOf(r.facts)) + ' · ' + esc(quietOf(r.quiet)) + '</span></div>'
      + (open ? '<label class="pr-field su-note">The note<textarea data-su-note rows="6" maxlength="1500">' + esc(note) + '</textarea></label>' : '<div class="pr-tom-text su-text">' + esc(note) + '</div>')
      + '<div class="pr-row">' + (r.text ? btn('text', '💬 Text', 'btn-orange') : '') + (r.email ? btn('email', '✉️ Email', r.text ? '' : 'btn-orange') : '') + btn('share', '📤 Share…')
      + btn('edit', open ? 'Done editing' : 'Edit') + btn('skip', 'Skip this week') + '</div>'
      + '<div class="pr-msg" aria-live="polite">' + esc(S.said[r.id] || '') + '</div></div>';
  }
  const names = (rows) => rows.map((r) => r.name + (r.why ? ' (' + r.why + ')' : '')).join(', ');

  function render() {
    const tom = $('schedTomorrow'), plan = $('todayPlan');
    const v = on() && Array.isArray(root._leads) ? list() : null;
    let el = $('schedUpdates');
    if (tom && tom.parentNode) {
      if (!el) { el = doc.createElement('div'); el.id = 'schedUpdates'; el.className = 'panel-body'; tom.parentNode.insertBefore(el, tom.nextSibling); }
      const any = v && (v.due.length || v.fix.length || v.left.length || v.later);
      el.hidden = !any;
      const at = doc.activeElement, mine = at && el.contains(at) && at.hasAttribute('data-su-note') ? [at.selectionStart, at.selectionEnd] : null;
      el.innerHTML = !any ? '' : '<div class="pr-h">Waiting to start: weekly note</div>'
        + '<div class="pr-muted su-lead">' + (v.due.length ? 'A note is ready for each customer below. Nothing goes out until you send it.' : 'No notes are due right now.') + '</div>'
        + (S.asked && !S.orders ? '<div class="pr-muted su-lead">The material orders did not load, so these notes leave materials out.</div>' : '')
        + v.due.map(rowHtml).join('')
        + (v.fix.length ? '<div class="pr-warn su-lead">The start day has passed for ' + esc(names(v.fix)) + '. Set a new day in Plan Jobs below and the note will be written.</div>' : '')
        + (v.later ? '<div class="pr-muted su-lead">' + v.later + (v.due.length ? ' more' : '') + ' waiting to start ' + (v.later === 1 ? 'was' : 'were') + ' contacted or skipped in the last ' + EVERY_DAYS + ' days.</div>' : '')
        + (v.left.length ? '<div class="pr-muted su-lead">Left out: ' + esc(names(v.left)) + '.</div>' : '');
      if (mine) { const t = el.querySelector('[data-su-note]'); if (t) { t.focus(); t.setSelectionRange(mine[0], mine[1]); } }
    }
    let home = $('homeStartUpdate');
    if (plan && plan.parentNode) {
      if (!home) { home = doc.createElement('div'); home.id = 'homeStartUpdate'; home.className = 'pr-needs'; plan.parentNode.insertBefore(home, plan.nextSibling); }
      const n = v ? v.due.length : 0;
      home.hidden = !n;
      home.innerHTML = n ? '<a class="pr-needs-link" href="#/schedule"><b>' + n + ' weekly note' + (n === 1 ? '' : 's') + ' ready</b> for ' + (n === 1 ? 'a customer' : 'customers') + ' waiting to start → Schedule</a>' : '';
    }
    if (tom && v) loadOrders();
  }

  async function save(id, startUpdate) {
    await root.updateDoc(root.doc(root.db, 'leads', id), { startUpdate, updatedAt: typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date() });
    const l = leadOf(id);
    if (l) l.startUpdate = startUpdate;
    delete S.typed[id]; if (S.open === id) S.open = '';
  }

  async function act(what, id) {
    const l = leadOf(id), row = list().due.find((r) => r.id === id);
    if (!l || !row || S.busy) return;
    if (what === 'edit') { S.open = S.open === id ? '' : id; render(); return; }
    S.said[id] = ''; S.busy = id; render();
    try {
      if (what === 'skip') { await save(id, skipped(l, new Date().toISOString())); toast('Skipped for a week', 'info'); return; }
      const text = str(noteOf(row)), share = root.NBDPhoneShare;
      if (!text) { S.said[id] = 'The note is empty.'; return; }
      if (!share) { S.said[id] = 'Sending did not load. Refresh the page and try again.'; return; }
      const co = company(), subject = 'An update on your ' + thing(l) + (co ? ' from ' + co : '');
      // preferSms with no number opens the mail app straight away, on a phone too.
      const r = await share.share(what === 'email' ? { text, email: l.email, subject, leadId: id, source: 'start_update', preferSms: true }
        : { text, phone: row.text ? l.phone : '', email: row.email ? l.email : '', subject, leadId: id, source: 'start_update', preferSms: what === 'text' });
      if (!r || !r.shared) { if (r && r.needsTap) S.said[id] = 'Tap it once more.'; return; }
      try { await save(id, sent(l, row.facts, r.via || what, new Date().toISOString(), uid())); toast('Marked as sent ✓', 'success'); }
      catch (e) { S.said[id] = 'It went out, but the date was not saved, so this row stays. Do not send it twice.'; }
    } catch (e) { S.said[id] = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; } finally { S.busy = ''; render(); }
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-su-act]'), row = t && t.closest('[data-su-lead]');
    if (row) act(t.getAttribute('data-su-act'), row.getAttribute('data-su-lead'));
  });
  doc.addEventListener('input', (ev) => {
    const t = ev.target, row = t && t.hasAttribute && t.hasAttribute('data-su-note') && t.closest('[data-su-lead]');
    if (!row) return;
    const id = row.getAttribute('data-su-lead'), r = list().due.find((x) => x.id === id);
    if (r) S.typed[id] = { base: r.note, text: t.value };
  });
  ['nbd:view-entered', 'nbd:data-refreshed', 'nbd:flags-loaded', 'nbd:company-profile-loaded'].forEach((n) => root.addEventListener(n, render));
  // A view is drawn a moment after the address changes.
  root.addEventListener('hashchange', () => { S.asked = false; [0, 400, 1500].forEach((t) => root.setTimeout(render, t)); });

  root.NBDStartUpdate = Object.assign({ render, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/weekly-start-update.css?v=1');
  render();
})(typeof window !== 'undefined' ? window : null);
