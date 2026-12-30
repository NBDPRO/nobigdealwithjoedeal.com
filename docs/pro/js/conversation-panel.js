/**
 * conversation-panel.js: the customer page's Conversation section (2026-12-29, flag customerConversation, off).
 *
 * Every text, call, email, portal message and website message with this customer, in time order, with the facts a
 * reply needs pinned on top. It only READS, each source with the query its own panel already uses, so every role sees
 * what it saw before and nothing more:
 *
 *   sms_log, email_log          Recent Communications' two scopes (customer-tasks-ui.js)
 *   leads/{id}/notes            the customer's texts to the company line
 *   phone_texts                 texts on the owner's phone (customer-calls.js), never for a viewer
 *   leads/{id}/portal_messages  the project page thread
 *   communications              Call / Text / Email buttons pressed on this page
 *   calls                       the list customer-calls.js has already read (window._nbdCalls)
 *   the lead                    website messages, new requests, call back asks
 *
 * One source failing never empties the page: the rest show and the note names what is missing. 25 at a time from each.
 * Nothing sends: Text and Email press the page's own buttons (your phone's composer), Project page goes to its box.
 *
 * Loaded by customer-calls.js once the calls are in. Rules: conversation-logic.js. CSP: no inline handler or style.
 */
(function () {
  'use strict';
  const w = window, doc = document;
  if (w.NBDConversation) return;

  const PAGE = 25, TIMEOUT_MS = 20000, STALE_MS = 30000;
  const SDK = '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
  const L = () => w.NBDConversationLogic;
  const uid = () => (w.auth && w.auth.currentUser && w.auth.currentUser.uid) || null;
  const claims = () => w._userClaims || {};
  const viewer = () => claims().role === 'viewer';
  const team = () => !!claims().companyId && (['company_admin', 'manager', 'viewer'].includes(claims().role || '') || claims().owner === true);
  const $ = (id) => doc.getElementById(id);

  let st = null, startAfter = null;

  // Paged sources: newest first by `by`, so an index that is already deployed serves each one.
  function pagedSources(leadId) {
    const X = L();
    const own = (col) => (team() ? [w.where('leadId', '==', leadId), w.where('companyId', '==', claims().companyId)] : [w.where('leadId', '==', leadId), w.where('uid', '==', uid())]);
    const list = [
      { key: 'sms', name: 'texts sent from here', at: ['sms_log'], where: own(), by: 'date', row: X.fromSmsLog },
      { key: 'email', name: 'emails', at: ['email_log'], where: own(), by: 'date', row: X.fromEmail },
      { key: 'note', name: 'texts they sent to the company line', at: ['leads', leadId, 'notes'], where: [], by: 'createdAt', row: X.fromLeadNote },
      { key: 'portal', name: 'project page messages', at: ['leads', leadId, 'portal_messages'], where: [], by: 'createdAt', row: X.fromPortal }
    ];
    if (!viewer()) list.push({ key: 'phone', name: 'texts on your phone', at: ['phone_texts'], where: [w.where('leadId', '==', leadId), w.where('userId', '==', uid())], by: 'sentAtMs', row: X.fromPhoneText });
    return list.map((s) => Object.assign(s, { rows: [], last: null, oldestMs: 0, more: true, state: 'loading' }));
  }
  function inTime(p) {
    let t = 0;
    return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('timed out')), TIMEOUT_MS); })]).finally(() => clearTimeout(t));
  }
  async function readPage(s) {
    const parts = s.where.concat([w.orderBy(s.by, 'desc')], s.last ? [startAfter(s.last)] : [], [w.limit(PAGE)]);
    const snap = await inTime(w.getDocs(w.query(w.collection(w.db, ...s.at), ...parts)));
    snap.docs.forEach((d) => {
      const data = d.data() || {}, r = s.row(d.id, data), ms = L().toMs(data[s.by]);
      if (r) s.rows.push(r);
      if (ms) s.oldestMs = ms;
    });
    s.last = snap.docs[snap.docs.length - 1] || s.last;
    s.more = snap.docs.length === PAGE;
  }
  async function readTaps(leadId) {
    const snap = await inTime(w.getDocs(w.query(w.collection(w.db, 'communications'), w.where('leadId', '==', leadId), w.where('userId', '==', uid()))));
    return snap.docs.map((d) => L().fromTap(d.id, d.data() || {})).filter(Boolean);
  }
  /** The next booked appointment, or null. Same read as the timeline's. */
  async function readNext(leadId) {
    const snap = await inTime(w.getDocs(w.query(w.collection(w.db, 'appointments'), w.where('leadId', '==', leadId), w.where('userId', '==', uid()))));
    return snap.docs.map((d) => d.data() || {}).filter((a) => !/cancel/i.test(String(a.status || '')) && L().toMs(a.startTime) > Date.now())
      .sort((a, b) => L().toMs(a.startTime) - L().toMs(b.startTime))[0] || null;
  }

  async function load(leadId) {
    const my = st = { leadId, at: Date.now(), paged: pagedSources(leadId), taps: [], failed: [], next: null, busy: true, first: true };
    paint();
    const settle = (name, p) => p.catch((e) => { console.warn('[conversation] not loaded:', name, e && (e.code || e.message)); my.failed.push(name); }).then(() => { if (st === my) paint(); });
    await Promise.all(my.paged.map((s) => settle(s.name, readPage(s).then(() => { s.state = 'ok'; }, (e) => { s.state = 'failed'; s.more = false; throw e; }))).concat([
      settle('the Call, Text and Email buttons', readTaps(leadId).then((r) => { my.taps = r; })),
      settle('appointments', readNext(leadId).then((a) => { my.next = a; }))
    ]));
    my.busy = false; my.first = false;
    if (st === my) paint();
    // The Invoices panel reads on its own; when it is slower than this, look once more for what is owed.
    if (!w._nbdInvoicePanel) setTimeout(() => { if (st === my && w._nbdInvoicePanel) paint(); }, 5000);
  }
  async function older() {
    const my = st;
    if (!my || my.busy) return;
    my.busy = true; paint();
    try {
      if (!startAfter) startAfter = (await import(SDK)).startAfter;
      await Promise.all(my.paged.filter((s) => s.more).map((s) => readPage(s).catch((e) => {
        console.warn('[conversation] older page not loaded:', s.name, e && (e.code || e.message));
        if (!my.failed.includes('older ' + s.name)) my.failed.push('older ' + s.name);
        s.more = false;
      })));
    } catch (e) { my.failed.push('older messages'); }
    my.busy = false;
    if (st === my) paint(true);
  }

  // ── painting ─────────────────────────────────────────────────────────────
  const esc = (s) => L().esc(s);
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const dir = (r) => (r.dir === 'in' ? 'From them' : 'From you');

  function rowHtml(r) {
    const bits = [dir(r)].concat(r.dayOnly ? [] : [time(r.ms)], r.status ? [r.status] : []);
    return '<li class="cnv-row cnv-' + (r.dir === 'in' ? 'in' : 'out') + (r.tap ? ' cnv-tap' : '') + '">'
      + '<div class="cnv-meta"><span class="cnv-kind">' + esc(L().KIND[r.kind] || 'Message') + '</span> ' + esc(bits.join(' · ')) + (r.urgent ? ' <span class="cnv-urgent">Urgent</span>' : '') + '</div>'
      + (r.title ? '<div class="cnv-title">' + esc(r.title) + '</div>' : '')
      + (r.text ? '<div class="cnv-text">' + esc(r.text) + '</div>' : '')
      + (r.jump ? '<button type="button" class="cnv-open" data-cnv-open="' + esc(r.jump) + '" aria-label="Open the original: ' + esc((L().KIND[r.kind] || 'Message') + ', ' + day(r.ms)) + '">Open</button>' : '') + '</li>';
  }
  function money(cents) { return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }); }
  const done = (f) => '<dl class="cnv-facts">' + f.map((x) => '<div class="cnv-fact' + (x[2] || '') + '"><dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd></div>').join('') + '</dl>';
  function factsHtml(lead, rows) {
    const X = L(), now = Date.now(), SW = w.NBDScheduleWindow, f = [];
    const stage = (typeof w.stageLabel === 'function' && w.stageLabel(lead.stage)) || lead.stage;
    if (stage) f.push(['Stage', stage]);
    const n = st.next, todayYmd = new Date(now - new Date(now).getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const job = /^\d{4}-\d{2}-\d{2}$/.test(String(lead.scheduledDate || '')) && lead.scheduledDate >= todayYmd
      ? 'Job: ' + ((SW && typeof SW.formatWindow === 'function' && SW.formatWindow(lead)) || lead.scheduledDate) : '';
    f.push(['Next', n ? day(X.toMs(n.startTime)) + ', ' + time(X.toMs(n.startTime)) : (job || (st.failed.includes('appointments') ? 'Could not load' : 'Nothing booked'))]);
    // The Invoices panel's own Total Owed. It is only there for someone who may read this customer's invoices.
    const inv = w._nbdInvoicePanel;
    if (inv && inv.leadId === st.leadId) f.push(['Owed', money(inv.owedCents)]);
    const real = rows.filter((r) => !(r.id === 'lead:first' && r.kind === 'request')), last = real[real.length - 1];
    // Half the sources in is no answer yet.
    if (st.first) return done(f.concat([['Last contact', 'Checking…'], ['Reply owed', 'Checking…']]));
    f.push(['Last contact', last ? (X.KIND[last.kind] || 'Message') + ', ' + dir(last).toLowerCase() + ', ' + X.ago(last.ms, now) : 'None yet']);
    const o = X.owes(rows, lead);
    f.push(['Reply owed', o.who === 'us' ? 'You, since ' + X.ago(o.sinceMs, now) : (o.who === 'them' ? 'Them' : 'Nobody'), o.who === 'us' ? ' cnv-owe' : '']);
    return done(f);
  }
  function replyHtml() {
    if (viewer()) return '';
    const text = doc.querySelector('#roofActionRow [data-roof="text"]'), mail = $('emailLink'), box = $('repMsgText'), ai = $('aiDraftsPanel');
    const b = [];
    if (ai && ai.style.display !== 'none' && ai.childElementCount) b.push(['ai', 'See the drafted reply']);
    if (text && !text.hidden) b.push(['text', 'Text']);
    if (mail && /^mailto:[^?\s]+@/.test(mail.getAttribute('href') || '')) b.push(['email', 'Email']);
    if (box) b.push(['portal', 'Project page']);
    return b.length ? '<div class="cnv-reply"><span class="cnv-reply-l">Reply by</span>' + b.map((x) => '<button type="button" class="btn btn-sm" data-cnv-reply="' + x[0] + '">' + esc(x[1]) + '</button>').join('')
      + '<span class="cnv-hint">Opens your own text or mail app. Nothing sends from here.</span></div>' : '';
  }
  function allRows() {
    const X = L(), calls = (w._nbdCalls && w._nbdCalls.leadId === st.leadId && w._nbdCalls.calls) || [];
    return X.merge([].concat(...st.paged.map((s) => s.rows), st.taps, calls.map(X.fromCall), X.leadRows(w._leadDoc)));
  }
  function paint(keep) {
    const host = $('conversationBody');
    if (!host || !st) return;
    const X = L(), rows = allRows(), view = X.shown(rows, st.paged), old = host.querySelector('.cnv-list');
    const fromEnd = old ? old.scrollHeight - old.scrollTop : 0, atEnd = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 40;
    const at = host.contains(doc.activeElement) ? doc.activeElement : null, had = at && (at.dataset.cnvAct || (at.classList.contains('cnv-list') && 'list'));
    const failed = st.failed.concat((w._nbdCalls && w._nbdCalls.failed) || []);
    let last = '';
    const list = view.rows.map((r) => { const d = day(r.ms), sep = d === last ? '' : '<li class="cnv-day">' + esc(d) + '</li>'; last = d; return sep + rowHtml(r); }).join('');
    host.innerHTML = factsHtml(w._leadDoc || {}, rows)
      + (failed.length ? '<div class="cnv-warn" role="status">Could not load: ' + esc(Array.from(new Set(failed)).join(', ')) + '. The rest is here. <button type="button" class="btn btn-sm" data-cnv-act="refresh">Try again</button></div>' : '')
      + (viewer() ? '<div class="cnv-hint">Calls and texts from the phone are not shown to a viewer.</div>' : '')
      + (view.more ? '<button type="button" class="btn btn-sm cnv-older" data-cnv-act="older"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Loading…' : 'Show older') + '</button>' : '')
      + (list ? '<ul class="cnv-list" tabindex="0" aria-label="Messages and calls, oldest first">' + list + '</ul>' : '<div class="cnv-empty">' + (st.busy ? 'Loading…' : (view.more ? 'Nothing in the newest ones. Show older to look further back.' : 'No messages or calls with this customer yet.')) + '</div>')
      + replyHtml()
      + '<p class="cnv-hint">Not here: emails they send you, and chats on Thumbtack or Yelp.</p>';
    const box = host.querySelector('.cnv-list');
    if (box) box.scrollTop = keep || !atEnd ? box.scrollHeight - fromEnd : box.scrollHeight;
    // A repaint takes the pressed button with it: put the keyboard back where it was, or on the list.
    if (had) { const b = (had !== 'list' && host.querySelector('[data-cnv-act="' + had + '"]:not(:disabled)')) || box; if (b) b.focus({ preventScroll: true }); }
  }

  // ── opening the original ─────────────────────────────────────────────────
  function go(el) {
    if (!el) return;
    for (let p = el; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    el.scrollIntoView({ block: 'start' });
    el.classList.add('cnv-found');
    setTimeout(() => el.classList.remove('cnv-found'), 2000);
  }
  function openOriginal(jump) {
    if (jump.indexOf('call:') === 0) {
      const id = jump.slice(5);
      go(Array.from(doc.querySelectorAll('[data-call-card]')).find((c) => c.getAttribute('data-call-card') === id) || $('callsTab'));
    } else go($(jump));
  }
  function reply(how) {
    if (how === 'text') { const a = doc.querySelector('#roofActionRow [data-roof="text"]'); if (a) a.click(); }
    else if (how === 'email') { if ($('emailLink')) $('emailLink').click(); }
    else if (how === 'ai') go($('aiDraftsPanel'));
    else if (how === 'portal') { go($('messagesTab')); const t = $('repMsgText'); if (t) t.focus({ preventScroll: true }); }
  }

  function mount() {
    if ($('conversationTab')) return true;
    const before = $('messagesTab');
    if (!before || !before.parentNode) return false;
    const sec = doc.createElement('div');
    sec.className = 'tab-content'; sec.id = 'conversationTab'; sec.setAttribute('data-label', 'Conversation');
    sec.innerHTML = '<div class="ui-page"><div class="panel cnv"><div class="cnv-head"><div class="panel-title">Conversation</div>'
      + '<button type="button" class="btn btn-sm" data-cnv-act="refresh">Refresh</button></div><div id="conversationBody"></div></div></div>';
    before.parentNode.insertBefore(sec, before);
    const link = doc.querySelector('#tabBar a[href="#messagesTab"]');
    if (link) { const a = doc.createElement('a'); a.href = '#conversationTab'; a.textContent = 'Conversation'; link.parentNode.insertBefore(a, link); }
    sec.addEventListener('click', (e) => {
      const t = e.target.closest('[data-cnv-act],[data-cnv-open],[data-cnv-reply]');
      if (!t) return;
      if (t.dataset.cnvAct === 'older') older();
      else if (t.dataset.cnvAct === 'refresh') load(w._customerId);
      else if (t.dataset.cnvOpen) openOriginal(t.dataset.cnvOpen);
      else if (t.dataset.cnvReply) reply(t.dataset.cnvReply);
    });
    if (w.location.hash === '#conversationTab') sec.scrollIntoView();
    return true;
  }

  /** Called every time customer-calls.js has read the calls. The first call builds the section. */
  async function show() {
    const id = w._customerId;
    if (!id || !uid() || !w._leadDoc) return;
    await w.ScriptLoader.load('css/conversation.css?v=1');
    await w.ScriptLoader.load('js/conversation-logic.js?v=1');
    if (!L() || !mount()) return;
    if (!st || st.leadId !== id || (!st.busy && Date.now() - st.at > STALE_MS)) await load(id);
    else paint();
  }

  w.NBDConversation = { show };
  show();
})();
