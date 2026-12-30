/**
 * conversation-inbox.js: "Messages to answer" on the dashboard (2026-12-29, flag customerConversation, off).
 *
 * Every customer whose last message is from them, urgent ones first. Urgent is a word list (leak, water, emergency,
 * today and the like, conversation-logic.js urgentWords), shown on the row so it is plain why it is on top. No AI.
 *
 * Who is on it comes from the lead's own stamps (already in memory) and one read of the newest texts on your phone.
 * The words of each message are then read from where they live, 30 customers at a time: a read that fails leaves the
 * row there and says so. Nothing is copied.
 *
 * NOTHING SENDS. "Draft text" files a draft through the callable the Follow-up board uses (fileLeadTextDraft, template
 * fu_reply_ack: same consent, STOP and wording checks). "I replied" stamps lastOutboundAt, the Follow-up board's stamp.
 * New leads nobody has answered are not here: they have their own timer (lead-wait.js).
 *
 * CSP: no inline handler or style. Rows and buttons are follow-up-board.css.
 */
(function () {
  'use strict';
  const w = window, doc = document;
  if (w.NBDConversationInbox) return;

  var FLAG = 'customerConversation';
  const PAGE = 30, AT_ONCE = 6;
  const VIA = { sms: 'Text', phone: 'Text', portal: 'Project page', site: 'Website message', request: 'New request', callback: 'Call back asked', call: 'Call' };
  const X = w.NBDConversationLogic;
  const esc = X.esc;
  let overlay = null, st = null;

  const claims = () => w._userClaims || {};
  const role = () => String(claims().role || '').toLowerCase();
  const uid = () => w._user && w._user.uid;
  const on = () => !!(w.NBDFlags && w.NBDFlags.enabled(FLAG)) && !!uid();
  const canAct = () => role() !== 'viewer' && role() !== 'member';
  function leads() {
    const all = Array.isArray(w._leads) ? w._leads : [];
    return role() === 'sales_rep' ? all.filter((l) => l && l.userId === uid()) : all;
  }
  const count = () => X.inbox(leads(), [], Date.now()).length;

  // The button joins the Pipeline's header beside Follow-ups. Built here, so the page carries nothing for it while off.
  function syncButton() {
    let b = doc.getElementById('conversationInboxBtn');
    if (!on()) { if (b) b.remove(); return; }
    if (!b) {
      const after = doc.getElementById('followUpBoardBtn');
      if (!after) return;   // the Pipeline view has not been opened yet
      b = doc.createElement('button');
      b.type = 'button'; b.id = 'conversationInboxBtn'; b.className = 'btn btn-ghost crm-hdr-btn';
      b.title = 'Customers whose last message is from them, urgent ones first';
      b.innerHTML = '💬 <span class="crm-hdr-btn-label">Messages to answer</span><span class="cnv-btn-n"></span>';
      b.addEventListener('click', open);
      after.insertAdjacentElement('afterend', b);
    }
    const n = count();
    b.querySelector('.cnv-btn-n').textContent = n ? String(n) : '';
  }

  // ── reading the words of each message, from where they live ──────────────
  const newest = async (path, by) => (await w.getDocs(w.query(w.collection(w.db, ...path), w.orderBy(by, 'desc'), w.limit(5)))).docs.map((d) => [d.id, d.data() || {}]);
  async function wordsOf(r) {
    if (r.via === 'sms') { const hit = (await newest(['leads', r.leadId, 'notes'], 'createdAt')).map((d) => X.fromLeadNote(d[0], d[1])).find(Boolean); return hit ? hit.text : ''; }
    if (r.via === 'portal') { const hit = (await newest(['leads', r.leadId, 'portal_messages'], 'createdAt')).map((d) => X.fromPortal(d[0], d[1])).find((x) => x.dir === 'in'); return hit ? hit.text : ''; }
    if (r.via === 'call') {
      if (role() === 'viewer') return '';
      const mine = ['company_admin', 'manager'].includes(role()) && claims().companyId ? w.where('companyId', '==', claims().companyId) : w.where('userId', '==', uid());
      const rows = (await w.getDocs(w.query(w.collection(w.db, 'thursday_calls'), w.where('leadId', '==', r.leadId), mine))).docs.map((d) => X.fromCall(Object.assign({ _id: d.id, _kind: 'thursday' }, d.data())));
      const hit = rows.filter(Boolean).sort((a, b) => b.ms - a.ms)[0];
      return hit ? hit.text : '';
    }
    return r.text || '';
  }
  /** Fill in the next PAGE rows' words, AT_ONCE at a time. */
  async function fill(my) {
    const todo = my.rows.slice(my.read, my.read + PAGE);
    const next = async () => {
      for (let r = todo.shift(); r; r = todo.shift()) {
        if (r.text !== null) continue;
        try { r.text = await wordsOf(r); } catch (e) { console.warn('[inbox] message not loaded', e && (e.code || e.message)); r.text = ''; r.failed = true; }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    my.read = Math.min(my.rows.length, my.read + PAGE);
  }
  async function phoneTexts() {
    if (role() === 'viewer') return [];
    const whose = ['company_admin', 'manager'].includes(role()) && claims().companyId ? w.where('companyId', '==', claims().companyId) : w.where('userId', '==', uid());
    return (await w.getDocs(w.query(w.collection(w.db, 'phone_texts'), whose, w.orderBy('sentAtMs', 'desc'), w.limit(200)))).docs.map((d) => d.data() || {});
  }
  async function load() {
    const my = st = { rows: [], read: 0, busy: true, msg: '', missing: '', acting: {} };
    paint();
    let texts = [];
    try { texts = await phoneTexts(); } catch (e) { console.warn('[inbox] phone texts not loaded', e && (e.code || e.message)); my.missing = 'texts on your phone'; }
    my.rows = X.inbox(leads(), texts, Date.now());
    await fill(my);
    my.busy = false;
    if (st === my) paint();
  }
  async function more() {
    const my = st;
    if (my.busy) return;
    my.busy = true; paint();
    await fill(my);
    my.busy = false;
    if (st === my) paint();
  }

  // ── the two buttons ──────────────────────────────────────────────────────
  async function act(id, fn) {
    const my = st;
    if (my.acting[id] || !canAct()) return;
    my.acting[id] = true; my.msg = ''; paint();
    try { my.msg = await fn(my); } catch (e) { my.msg = 'That did not go through: ' + ((e && e.message) || 'unknown error'); }
    my.acting[id] = false;
    if (st === my) paint();
    syncButton();
  }
  const replied = (id) => act(id, async (my) => {
    await w.updateDoc(w.doc(w.db, 'leads', id), { lastOutboundAt: w.serverTimestamp() });
    const l = (w._leads || []).find((x) => x && x.id === id);
    if (l) l.lastOutboundAt = new Date();
    const at = my.rows.findIndex((r) => r.leadId === id);
    if (at >= 0) { my.rows.splice(at, 1); if (at < my.read) my.read--; }
    return 'Marked as answered. They come back only if they write again.';
  });
  const draft = (id) => act(id, async (my) => {
    const ef = w.NBDEstimateFollowups;
    if (!ef || typeof ef.callable !== 'function') throw new Error('drafting is still loading, try again');
    const out = await ef.callable('fileLeadTextDraft', { leadId: id, template: 'fu_reply_ack' });
    if (out.status === 'filed' || out.status === 'already_filed') { const r = my.rows.find((x) => x.leadId === id); if (r) r.drafted = true; }
    return String(out.message || (out.status === 'filed' ? 'Draft filed.' : 'Not drafted.'));
  });

  // ── painting ─────────────────────────────────────────────────────────────
  function rowHtml(r, now) {
    const id = esc(r.leadId), dis = st.acting[r.leadId] ? ' disabled' : '', href = '/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '#conversationTab';
    const stage = (typeof w.stageLabel === 'function' && w.stageLabel(r.stage)) || r.stage;
    return '<li class="fub-row' + (r.words.length ? ' cnv-row-urgent' : '') + '"><div class="fub-top"><a class="fub-name" href="' + href + '">' + esc(r.name) + '</a></div>'
      + '<div class="fub-meta">' + (r.words.length ? '<span class="cnv-urgent">Says ' + esc(r.words.slice(0, 3).join(', ')) + '</span>' : '')
      + '<span class="fub-chip">' + esc(VIA[r.via] || 'Message') + '</span><span>' + esc(X.ago(r.ms, now)) + '</span>' + (stage ? '<span>' + esc(stage) + '</span>' : '') + (r.dnc ? '<span class="fub-chip">Do not contact</span>' : '') + '</div>'
      + '<div class="' + (r.text ? 'cnv-said' : 'cnv-hint') + '">' + esc(r.text || (r.failed ? 'Could not load the message. Open the conversation to see it.' : 'Open the conversation to see it.')) + '</div>'
      + (r.drafted ? '<div class="fub-note">Draft waiting in your Agent inbox. Edit it there and send it from your phone.</div>' : '')
      + '<div class="fub-acts"><a class="btn btn-ghost fub-btn" href="' + href + '">Open conversation</a>'
      + (canAct() && !r.dnc && r.hasPhone && !r.drafted ? '<button type="button" class="fub-btn" data-cni="draft" data-id="' + id + '"' + dis + '>Draft text</button>' : '')
      + (canAct() ? '<button type="button" class="fub-btn" data-cni="replied" data-id="' + id + '"' + dis + '>I replied</button>' : '') + '</div></li>';
  }
  function paint() {
    if (!overlay) return;
    const now = Date.now(), rows = X.rank(st.rows.slice(0, st.read), now), left = st.rows.length - st.read;
    overlay.querySelector('.cnv-inbox').innerHTML = (st.msg ? '<div class="fub-result" role="status">' + esc(st.msg) + '</div>' : '')
      + (st.missing ? '<div class="cnv-warn" role="status">Could not load: ' + esc(st.missing) + '. The rest is here.</div>' : '')
      + (rows.length ? '<ul class="fub-list">' + rows.map((r) => rowHtml(r, now)).join('') + '</ul>' : '<p class="fub-empty">' + (st.busy ? 'Loading…' : 'Nobody is waiting on an answer.') + '</p>')
      + (left > 0 && !(st.busy && !rows.length) ? '<button type="button" class="fub-btn fub-promise" data-cni="more"' + (st.busy ? ' disabled' : '') + '>' + (st.busy ? 'Loading…' : 'Show older (' + left + ' more)') + '</button>' : '');
  }
  function open() {
    if (!on() || overlay) return;
    const opener = doc.activeElement;
    overlay = doc.createElement('div');
    overlay.className = 'fub-overlay';
    overlay.innerHTML = '<div class="fub-box" role="dialog" aria-modal="true" aria-labelledby="cniTitle"><div class="fub-head"><h2 class="fub-title" id="cniTitle">Messages to answer</h2>'
      + '<button type="button" class="fub-x" data-cni="close" aria-label="Close">×</button></div>'
      + '<p class="fub-sub">Customers whose last message is from them. Urgent words from the last 7 days go first. Nothing sends from here.</p><div class="cnv-inbox"></div></div>';
    overlay.addEventListener('click', (e) => {
      const t = e.target.closest('[data-cni]'), a = t && t.dataset.cni;
      if (a === 'close') close();
      else if (a === 'more') more();
      else if (a === 'replied') replied(t.dataset.id);
      else if (a === 'draft') draft(t.dataset.id);
    });
    doc.body.appendChild(overlay);
    if (w.nbdOverlay) w.nbdOverlay.attach(overlay.firstElementChild, { close: close });   // Escape, focus in and back, Tab stays inside
    else overlay._opener = opener;
    load();
  }
  function close() {
    if (!overlay) return;
    const o = overlay; overlay = null; st = null;
    o.remove();
    if (o._opener && o._opener.focus) o._opener.focus();
  }

  w.addEventListener('nbd:data-refreshed', syncButton);
  w.addEventListener('nbd:flags-loaded', syncButton);
  w.addEventListener('nbd:view-entered', syncButton);
  syncButton();
  w.NBDConversationInbox = { open: open, close: close, sync: syncButton };
})();
