/**
 * stage-outbox.js — window.NBDStageOutbox: a stage move made with no signal is kept on this phone and made once when
 * signal is back (2026-12-29).
 *
 * WHY NOT FIRESTORE'S OWN QUEUE. A stage move is a transaction (stage-write.js commitStageChange): it reads the lead on
 * the server and refuses to write over a move somebody else made first. A transaction needs the server, so with no
 * signal the move failed and the card jumped back. A plain queued write would survive, but it is blind: sent hours
 * later it would overwrite whatever happened meanwhile. So the MOVE is kept here, and the same transaction runs later.
 *
 *   board / customer page / Edit Lead -> commitStageChange(id, to, from, { canWait: true, lead })
 *      no signal (or an earlier move of that customer still waits here) -> keep()
 *      signal lost on the way, or no answer in SLOW_MS -> keep(), marked as tried
 *   flush()  one move at a time, oldest first, after Firestore's own queue is empty (a field the move needs may be in
 *      it), one tab at a time -> stage-write.js sendWaitingMove(move)
 *
 * ONCE. A move is known by the time it was made, which is its stageHistory timestamp. The transaction looks for that
 * entry first, so a move that did land before the phone heard back is never written twice; the server's own automations
 * run off that one write.
 *
 * SOMEBODY ELSE MOVED IT. Their stage is kept. The move, and later ones of the same customer, are dropped and the one
 * notice (offline-sync-status.js) says so until it is tapped away. The same for a move the server refuses, or one whose
 * required field was emptied meanwhile.
 *
 * Moving a card back to where it was, before the move was ever sent, just forgets the move.
 *
 * STORAGE. localStorage nbd_stage_moves_v1: ids, stage keys, times, a lost reason, and in a notice the customer's name.
 * It is work, not a cache, so sign-out keeps it (nbd-auth.js KEEP) and only the person who made a move sees or sends it.
 *
 * To turn it back: drop `canWait: true` in the callers. A move with no signal then fails and reverts, as before.
 */
import { requiredFieldsFor, CLASSIFICATION_REQUIRED, normalizeStage, inferJobType, requiredFieldLabel } from './crm-stages.js';

(function () {
  'use strict';
  const w = window;
  if (w.NBDStageOutbox) return;

  const STORE = 'nbd_stage_moves_v1';
  const LOCK = 'nbd-stage-moves';
  const SLOW_MS = 8000;                    // no answer to a live move by then: keep it here
  const SEND_MS = 20000;                   // one waiting move's turn
  const OPEN_MS = 60000;                   // a live attempt that never answers stops blocking its retry
  const TICK_MS = 10000;
  const REFUSALS = 3;                      // a refusal can be a sign-in token being renewed: three before it is believed
  const SENT_MS = 2 * 60 * 1000;           // a book read just before a move landed must not show the old stage
  const NOTICE_MS = 14 * 24 * 3600 * 1000;

  const _busy = new Set();                 // moves this page is sending right now
  let _sent = [];                          // moves that landed a moment ago
  let _known = null;                       // the notices this page has already told its screens about

  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  function uid() {
    const u = w._user || (w.auth && w.auth.currentUser) || (w._auth && w._auth.currentUser) || null;
    return (u && u.uid) || null;
  }

  // ── storage ─────────────────────────────────────────────────────────
  function read() {
    let v = null;
    try { v = JSON.parse(w.localStorage.getItem(STORE) || 'null'); } catch (_) { v = null; }
    const arr = (a) => (Array.isArray(a) ? a.filter((x) => x && x.id && x.leadId && x.uid) : []);
    return { moves: arr(v && v.moves), kept: arr(v && v.kept) };
  }
  function write(st) {
    try {
      if (!st.moves.length && !st.kept.length) w.localStorage.removeItem(STORE);
      else w.localStorage.setItem(STORE, JSON.stringify(st));
      return true;
    } catch (_) { return false; }
  }
  function usable() {
    if (!uid()) return false;
    try { w.localStorage.setItem(STORE + '_t', '1'); w.localStorage.removeItem(STORE + '_t'); return true; } catch (_) { return false; }
  }
  const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
  let _memo = { raw: 0, me: '', list: [] };   // a board asks once per card
  function mine() {
    const me = uid();
    let raw = null;
    try { raw = w.localStorage.getItem(STORE); } catch (_) { raw = null; }
    if (!me || !raw) return [];
    if (_memo.raw !== raw || _memo.me !== me) _memo = { raw, me, list: read().moves.filter((m) => m.uid === me).sort(byTime) };
    return _memo.list;
  }
  const same = (m, leadId, jobId) => m.leadId === leadId && (m.jobId || null) === (jobId || null);
  function waiting(leadId, jobId) { return mine().filter((m) => same(m, leadId, jobId)); }
  function remove(ids) { const st = read(); st.moves = st.moves.filter((m) => ids.indexOf(m.id) === -1); write(st); }

  function fire(type, detail) { try { w.dispatchEvent(new CustomEvent(type, { detail: detail || {} })); } catch (_) { /* no events here */ } }
  const changed = () => fire('nbd:stage-outbox');

  // ── keeping a move ──────────────────────────────────────────────────
  // The required fields that WERE filled in when the move was made: the sender checks they still are.
  function _filled(lead, to) {
    try {
      const l = lead || {};
      return (requiredFieldsFor(l.jobType || inferJobType(l), to) || []).concat(CLASSIFICATION_REQUIRED[normalizeStage(to)] || [])
        .filter((f) => l[f] !== undefined && l[f] !== null && l[f] !== '');
    } catch (_) { return []; }
  }
  // The newest stage entry this phone had seen. Anything newer on the server is a move the person did not know about.
  function _seen(rec) {
    return (Array.isArray(rec && rec.stageHistory) ? rec.stageHistory : []).reduce((max, h) => {
      const t = h && (h.timestamp || h.at);
      return typeof t === 'string' && t > max ? t : max;
    }, '');
  }

  /**
   * @param {{leadId, jobId?, from, to, at?, isLost?, lost?, jobType?, drag?}} m
   * @param {{lead?: Object, tried?: boolean}} [o] lead: the record on screen (the job, for a job's move)
   * @returns {{queued: true, id?: string, cancelled?: true}} throws when the phone cannot store it
   */
  function keep(m, o) {
    o = o || {};
    const me = uid();
    const st = read();
    const list = waiting(m.leadId, m.jobId);
    const last = list[list.length - 1];
    if (last && !o.tried && !last.tries && !_busy.has(last.id) && m.to === last.from) {
      remove([last.id]);
      changed();
      return { queued: true, cancelled: true };
    }
    let at = m.at || new Date().toISOString();
    if (last && at <= last.at) at = new Date(Date.parse(last.at) + 1).toISOString();
    const rec = {
      id: [m.leadId, m.jobId || '', at].join('|'), uid: me, leadId: m.leadId, jobId: m.jobId || null,
      from: m.from == null ? null : m.from, to: m.to, at, isLost: !!m.isLost, lost: m.lost || null,
      jobType: m.jobType || null, drag: !!m.drag, tries: o.tried ? 1 : 0,
      activeJobId: (!m.jobId && o.lead && o.lead.activeJobId) || null,
      seen: o.lead ? _seen(o.lead) : null, need: o.lead ? _filled(o.lead, m.to) : [],
    };
    st.moves.push(rec);
    if (!me || !write(st)) throw new Error('This phone could not store the move. Try again when you have signal.');
    changed();
    if (!offline()) setTimeout(flush, 0);
    return { queued: true, id: rec.id };
  }
  /** A live attempt that is still open: its answer settles the move, and nothing sends it again meanwhile. */
  function follow(id, attempt) {
    _busy.add(id);
    const t = setTimeout(() => _busy.delete(id), OPEN_MS);
    const done = () => { clearTimeout(t); _busy.delete(id); return mine().find((m) => m.id === id); };
    attempt.then((r) => { const m = done(); if (m) landed(m, r); }, (e) => { const m = done(); if (m) refused(m, e); });
  }

  // ── what the screens show while it waits ────────────────────────────
  function _role(k) { try { return typeof w.stageRole === 'function' ? w.stageRole(k) : null; } catch (_) { return null; } }
  function _show(rec, leadId, jobId) {
    const now = Date.now();
    _sent = _sent.filter((m) => m.until > now);
    const hist = Array.isArray(rec.stageHistory) ? rec.stageHistory : [];
    let last = null, wait = false;
    _sent.filter((m) => same(m, leadId, jobId)).concat(waiting(leadId, jobId)).sort(byTime).forEach((m) => {
      if (hist.some((h) => h && h.timestamp === m.at && h.to === m.to)) return;   // the record already has it
      const cur = last ? last.to : rec.stage;
      if (cur && cur !== m.from && cur !== m.to) return;                          // somewhere else: show the truth
      last = m;
      if (!m.until) wait = true;
    });
    if (last) {
      rec.stage = last.to;
      const role = _role(last.to);
      if (role) rec.stageRole = role;
      rec.stageStartedAt = new Date(last.at);
      if (last.lost) Object.assign(rec, last.lost);
      if (!jobId) {
        if (typeof w.normalizeStage === 'function' || '_stageKey' in rec) rec._stageKey = typeof w.normalizeStage === 'function' ? w.normalizeStage(last.to) : last.to;
        if (role) rec._stageRole = role;
      }
    }
    if (wait) rec._stageWaiting = true; else delete rec._stageWaiting;
    return rec;
  }
  /** Lay the waiting moves over a lead just read from the server or the phone. */
  function overlay(lead) { return lead && lead.id ? _show(lead, lead.id, null) : lead; }
  function overlayJobs(leadId, jobs) { (jobs || []).forEach((j) => { if (j && j.id) _show(j, leadId, j.id); }); return jobs; }

  // ── sending ─────────────────────────────────────────────────────────
  function _within(p, ms) {
    p.catch(() => {});
    return Promise.race([p, new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('no answer'), { code: 'deadline-exceeded' })), ms))]);
  }
  async function _writesSettled() {
    const s = w.NBDFirestoreSync;
    if (!s || typeof s.waitForPendingWrites !== 'function') return true;
    try { await _within(Promise.resolve(s.waitForPendingWrites()), SEND_MS); return true; } catch (_) { return false; }
  }

  function landed(m, r) {
    r = r || {};
    remove([m.id]);
    _sent.push(Object.assign({}, m, { until: Date.now() + SENT_MS }));
    fire('nbd:stage-move', { kind: 'sent', leadId: m.leadId, jobId: m.jobId, from: m.from, to: m.to, historyEvent: r.historyEvent || null, enteredWon: !!r.enteredWon });
    changed();
  }

  const WHY = { STAGE_RACE_LOST: 'moved', STAGE_NEEDS_FIELDS: 'needs', LOST_REASON_REQUIRED: 'needs', 'Lead not found': 'gone', STAGE_LEAD_GONE: 'gone' };
  /** → true when the move is settled (done elsewhere, or dropped with a notice); false = try again later. */
  function refused(m, e) {
    const msg = (e && e.message) || '';
    const code = String((e && e.code) || '');
    if (msg === 'STAGE_RACE_NOOP') { landed(m, {}); return true; }
    let why = WHY[msg] || (/not-found/.test(code) ? 'gone' : '');
    if (!why && /permission-denied|invalid-argument/.test(code) && (m.tries || 0) + 1 >= REFUSALS) why = 'refused';
    if (!why) return false;
    const info = (e && e.current) || {};
    const st = read();
    const drop = st.moves.filter((x) => x.uid === m.uid && same(x, m.leadId, m.jobId)).sort(byTime);
    const local = (Array.isArray(w._leads) ? w._leads : []).find((l) => l && l.id === m.leadId) || {};
    const name = (l) => ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.name || l.address || '';
    st.moves = st.moves.filter((x) => drop.indexOf(x) === -1);
    st.kept = st.kept.filter((k) => Date.now() - k.when < NOTICE_MS).concat({
      id: m.id, uid: m.uid, leadId: m.leadId, jobId: m.jobId, why, when: Date.now(),
      to: (drop[drop.length - 1] || m).to, now: info.stage || null, name: String(name(info) || name(local)).slice(0, 80),
      needs: why === 'needs' ? (info.missing || []).slice(0, 6) : [],
    });
    write(st);
    _tell();
    changed();
    return true;
  }
  // Every open tab moves its card back, whichever tab found out.
  function _tell() {
    const me = uid();
    const kept = read().kept.filter((k) => k.uid === me);
    const known = _known || new Set();
    _known = new Set(kept.map((k) => k.id));
    kept.filter((k) => !known.has(k.id)).forEach((k) => fire('nbd:stage-move', { kind: 'kept', leadId: k.leadId, jobId: k.jobId, to: k.to, now: k.now, why: k.why }));
  }

  let _flushing = null;
  function flush() {
    if (!_flushing) {
      _flushing = Promise.resolve().then(_turn).catch((e) => console.warn('[stage-outbox] not sent yet:', e && e.message))
        .then(() => { _flushing = null; });
    }
    return _flushing;
  }
  function _turn() {
    if (offline() || !mine().length || !w.db || typeof w.runTransaction !== 'function') return undefined;
    const locks = typeof navigator !== 'undefined' && navigator.locks;
    if (locks && typeof locks.request === 'function') return locks.request(LOCK, { ifAvailable: true }, (l) => (l ? _drain() : undefined));
    return _drain();
  }
  async function _drain() {
    if (!(await _writesSettled())) return;
    const { sendWaitingMove } = await import('./stage-write.js');
    const held = [];
    while (!offline()) {
      const m = mine().find((x) => !held.some((h) => same(x, h.leadId, h.jobId)));
      if (!m) return;
      if (_busy.has(m.id)) { held.push(m); continue; }
      // Marked as tried BEFORE it goes: from here on it may have landed, so it is never simply forgotten.
      const st = read();
      const row = st.moves.find((x) => x.id === m.id);
      if (row) row.tries = (row.tries || 0) + 1;
      write(st);
      _busy.add(m.id);
      try {
        const r = await _within(sendWaitingMove(m), SEND_MS);
        landed(m, r);
      } catch (e) {
        if (!refused(m, e)) held.push(m);
      } finally { _busy.delete(m.id); }
    }
  }

  // ── the one notice (offline-sync-status.js) ─────────────────────────
  function _stage(k) { try { return (typeof w.stageLabel === 'function' && w.stageLabel(k)) || k; } catch (_) { return k; } }
  function notice() {
    const me = uid();
    const k = me && read().kept.find((x) => x.uid === me && Date.now() - x.when < NOTICE_MS);
    if (!k) return null;
    const lead = (k.name || 'A customer') + ' was not moved to "' + _stage(k.to) + '". ';
    const why = {
      moved: 'It was moved somewhere else while this phone had no signal, so it stays ' + (k.now ? 'in "' + _stage(k.now) + '"' : 'where it is') + '.',
      needs: 'That stage needs ' + (k.needs.length ? k.needs.map((f) => requiredFieldLabel(f)).join(', ') : 'more filled in') + ' first.',
      gone: 'The customer is no longer in the CRM.',
      refused: 'The CRM did not allow it.',
    }[k.why] || '';
    return { id: k.id, text: lead + why };
  }
  function dismiss(id) { const st = read(); st.kept = st.kept.filter((k) => k.id !== id); write(st); changed(); }

  w.NBDStageOutbox = {
    SLOW_MS, offline, usable, keep, follow, waiting, count: () => mine().length, overlay, overlayJobs, flush, notice, dismiss,
  };

  _known = new Set(read().kept.map((k) => k.id));
  w.addEventListener('online', flush);
  w.addEventListener('storage', (e) => { if (!e || e.key === STORE) { _tell(); changed(); } });
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
  }
  setInterval(flush, TICK_MS);
})();
