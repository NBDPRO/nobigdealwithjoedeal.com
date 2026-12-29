/**
 * job-clips.js: walkthrough videos on a job (flag jobClips, off unless it is switched on; 2026-12-29).
 *
 * On the job's Photos tab, under Take photo: Record a walkthrough, Add a video, and the job's videos. A video opens
 * in a window: play it, take a still, draft a note from the voice, show it to the customer, delete it.
 *
 * Recording uses the phone's own camera app (a file input with capture), not MediaRecorder. MediaRecorder would stop
 * itself at 3 minutes and make smaller files, but on an iPhone it dies with the page when a call comes in or the app
 * goes to the background, asks for the camera again on every launch from the home screen, and has no zoom, no light
 * and no steady-shot. The camera app survives all of that, on Android too. The cost: it cannot be stopped at 3
 * minutes, so the length is checked after, and a longer one can still be saved to the phone.
 *
 * Uploads: kept on the phone first (job-clip-store.js) when there is room, then sent with the resumable upload. With
 * no signal it pauses and goes on from the same place; closed and reopened, a kept video starts over. When the phone
 * cannot keep it the row says so, and offers to save the file. Everything after the upload is the server's
 * (functions/job-clips-core.js): this file writes no clip record, and opens no Storage file except by a signed link
 * the server made for an hour.
 *
 * Loaded by dark-features.js only with the flag on. The top half is pure: tests/job-clips-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'jobClips';
  const MAX_SECONDS = 180, GRACE = 5, MAX_BYTES = 300 * 1024 * 1024; // functions/job-clips-logic.js has the same
  const TYPES = /^video\/(mp4|quicktime|x-m4v|webm|3gpp)$/;
  const BY_NAME = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm', '3gp': 'video/3gpp' };

  /** The file's type; some Android pickers leave it empty, so the name decides then. */
  function typeOf(file) {
    const t = String((file && file.type) || '').toLowerCase().split(';')[0].trim();
    return t || BY_NAME[String((file && file.name) || '').toLowerCase().split('.').pop()] || '';
  }
  /** Why this file cannot go up, or ''. seconds null = the browser could not read the length; the server checks it. */
  function problem(file, seconds) {
    if (!file || !file.size) return 'That file is empty.';
    if (!TYPES.test(typeOf(file))) return 'That file is not a video this can use. MP4, MOV and WebM work.';
    if (seconds > MAX_SECONDS + GRACE) return 'That video is ' + clock(seconds) + ' long. Keep it to 3 minutes or less.';
    if (file.size > MAX_BYTES) return 'That video is ' + Math.round(file.size / 1048576) + ' MB. The most is 300 MB. Record a shorter one, or set the camera to 1080p.';
    return '';
  }
  function clock(sec) { const s = Math.max(0, Math.round(Number(sec) || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

  /** Worth another go by itself? No signal and a tired server are; a refusal is not. */
  function passes(code) {
    const c = String(code || '').replace(/^(functions|storage)\//, '');
    return ['retry-limit-exceeded', 'unknown', 'unavailable', 'deadline-exceeded', 'internal', 'server-file-wrong-size', 'cancelled'].indexOf(c) !== -1 || !c;
  }
  const waitMs = (tries) => Math.min(5 * 60000, 5000 * Math.pow(2, Math.max(0, tries - 1)));

  /** What the row of a video on its way says. Never promises more than the phone can do. */
  function upText(j) {
    if (j.failed) return j.failed;
    const pct = j.pct > 0 ? ' at ' + j.pct + '%' : '';
    const head = j.state === 'saving' ? 'Saving it on this phone…'
      : j.state === 'offline' || j.state === 'slow' ? (j.state === 'slow' ? 'Weak signal.' : 'No signal.') + ' Waiting' + pct + ', and it goes on by itself when the signal is back.'
      : j.state === 'waiting' ? 'The upload stopped' + pct + '. Trying again soon.'
      : 'Uploading' + (j.pct > 0 ? ' ' + j.pct + '%' : '…');
    if (j.state === 'saving') return head;
    return head + (j.kept ? ' You can close the app: this phone keeps the video and sends it again from the start next time you open NBD Pro.'
      : ' Keep NBD Pro open until it is done. This phone has no safe place to keep the video, so closing the app loses it.');
  }
  /** What a finished row says. */
  function statusText(c, nowMs) {
    if (c.status === 'ready') return c.customerVisible ? 'The customer can see this, without sound' : 'Only your team can see this';
    if (c.status === 'failed') return c.error || 'This video could not be converted.';
    if (c.status === 'uploading') return 'Not fully uploaded. It is waiting on the phone that recorded it.';
    if (c.status === 'processing' && nowMs - (Number(c.startedAtMs) || nowMs) > 20 * 60000) return 'This is taking too long.';
    return 'Getting it ready to play…';
  }
  const canRetry = (c, nowMs) => (Number(c.attempts) || 0) < 3 && (c.status === 'failed' || (c.status === 'processing' && nowMs - (Number(c.startedAtMs) || nowMs) > 20 * 60000));

  const api = { FLAG, MAX_SECONDS, GRACE, MAX_BYTES, typeOf, problem, clock, passes, waitMs, upText, statusText, canRetry };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDJobClips) return;

  // ═══ shared bits ═════════════════════════════════════════════════════
  const doc = root.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const flagOn = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG));
  const on = () => flagOn() && (root._userClaims || {}).role !== 'viewer';
  const me = () => (root._user && root._user.uid) || '';
  const saidBy = (e) => (e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not work. Try again.');
  const ask = (q) => Promise.resolve((root.nbdConfirm || ((m) => root.confirm(m)))(q));
  const call = async (name, data) => (await root._httpsCallable(root._functions, name)(data)).data || {};
  const clipCall = (op, leadId, clipId, more) => call('jobClip', Object.assign({ op, leadId, clipId }, more));
  const S = { lists: {}, jobs: {}, sent: {}, open: null, poll: 0, running: false, wake: 0 };
  /** Just sent from here: the server hears of it a moment later. */
  const justSent = (c) => c.status === 'uploading' && Date.now() - (S.sent[c.id] || 0) < 3 * 60000;

  // ═══ the job's videos ════════════════════════════════════════════════
  async function load(leadId) {
    const L = S.lists[leadId] || (S.lists[leadId] = { rows: null, error: false });
    if (L.busy) return;
    L.busy = true;
    try {
      const snap = await root.getDocs(root.collection(root.db, 'leads', leadId, 'clips')), rows = [];
      snap.forEach((d) => rows.push(Object.assign({}, d.data(), { id: d.id })));
      L.rows = rows.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      L.error = false;
    } catch (e) { L.error = true; }
    L.busy = false;
    redraw(leadId);
    const moving = (L.rows || []).some((c) => !c.deletedAtMs && (justSent(c) || c.status === 'queued' || (c.status === 'processing' && !canRetry(c, Date.now()))));
    clearTimeout(S.poll);
    if (moving && doc.querySelector('.jc-card[data-jc-lead="' + leadId + '"]')) S.poll = setTimeout(() => load(leadId), 8000);
  }
  const rowsOf = (leadId) => (S.lists[leadId] && S.lists[leadId].rows) || [];
  const clipOf = (leadId, id) => rowsOf(leadId).find((c) => c.id === id) || null;
  const day = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'Video');

  function upRow(j) {
    return '<li class="jc-row is-up" data-jc-id="' + esc(j.id) + '"><div class="jc-what"><b>' + esc(day(j.takenAtMs)) + (j.seconds ? ' · ' + clock(j.seconds) : '') + '</b><span class="jc-stat' + (j.failed ? ' is-bad' : '') + '">' + esc(upText(j)) + '</span></div>'
      + (j.failed || j.state === 'saving' ? '' : '<progress class="jc-bar" max="100" value="' + (j.pct || 0) + '" aria-label="Upload"></progress>')
      + '<div class="jc-btns">' + (j.failed ? '<button type="button" class="btn btn-ghost" data-jc="again">Try again</button><button type="button" class="btn btn-ghost" data-jc="drop">Discard</button>' : '')
      + (j.failed || !j.kept ? '<button type="button" class="btn btn-ghost" data-jc="tophone">Save to this phone</button>' : '') + '</div></li>';
  }
  function clipRow(c) {
    const now = Date.now();
    if (justSent(c)) c = Object.assign({}, c, { status: 'queued' });
    return '<li class="jc-row" data-jc-id="' + esc(c.id) + '"><div class="jc-what"><b>' + esc(day(c.createdAtMs)) + (c.durationSec ? ' · ' + clock(c.durationSec) : '') + '</b><span class="jc-stat' + (c.status === 'failed' ? ' is-bad' : c.customerVisible ? ' is-shown' : '') + '">' + esc(statusText(c, now)) + '</span></div><div class="jc-btns">'
      + (c.status === 'ready' ? '<button type="button" class="btn btn-ghost" data-jc="open">▶ Open</button>' : '')
      + (canRetry(c, now) ? '<button type="button" class="btn btn-ghost" data-jc="retry">Try again</button>' : '')
      + (c.status === 'failed' ? '<button type="button" class="btn btn-ghost" data-jc="original">Get the phone\'s file</button><button type="button" class="btn btn-ghost" data-jc="delete">Delete</button>' : '')
      + (c.status === 'uploading' ? '<button type="button" class="btn btn-ghost" data-jc="delete">Delete</button>' : '') + '</div></li>';
  }
  /** The card on the Photos tab (customer-photo-hub.js draws it). */
  function card(leadId) {
    if (!on() || !leadId) return '';
    const L = S.lists[leadId];
    if (!L) setTimeout(() => load(leadId), 0);
    const ups = Object.keys(S.jobs).map((k) => S.jobs[k]).filter((j) => j.leadId === leadId);
    const all = rowsOf(leadId).filter((c) => !S.jobs[c.id]), live = all.filter((c) => !c.deletedAtMs), gone = all.filter((c) => c.deletedAtMs);
    return '<section class="jc-card" data-jc-lead="' + esc(leadId) + '" aria-label="Walkthrough videos"><div class="jc-t"><b>Walkthrough videos</b></div>'
      + '<div class="jc-cap"><button type="button" class="cph-btn" data-jc="record">🎥 Record a walkthrough</button><button type="button" class="cph-btn" data-jc="add">⬆ Add a video</button></div>'
      + '<p class="jc-note">Up to 3 minutes. Talk while you walk: the sound stays with your team.</p>'
      + (L && L.error ? '<p class="jc-note is-bad" role="alert">The videos on this job did not load. <button type="button" class="jc-link" data-jc="reload">Try again</button></p>' : !L || !L.rows ? '<p class="jc-note">Loading videos…</p>' : '')
      + (ups.length || live.length ? '<ul class="jc-list">' + ups.map(upRow).join('') + live.map(clipRow).join('') + '</ul>' : '')
      + (gone.length ? '<details class="jc-trash"' + (S.trashOpen ? ' open' : '') + '><summary>Deleted videos (' + gone.length + ')</summary><p class="jc-note">Kept 30 days, then removed for good.</p><ul class="jc-list">'
        + gone.map((c) => '<li class="jc-row" data-jc-id="' + esc(c.id) + '"><div class="jc-what"><b>' + esc(day(c.createdAtMs)) + (c.durationSec ? ' · ' + clock(c.durationSec) : '') + '</b></div><div class="jc-btns"><button type="button" class="btn btn-ghost" data-jc="restore">Put back</button><button type="button" class="btn btn-ghost" data-jc="remove">Remove for good</button></div></li>').join('') + '</ul></details>' : '')
      + '</section>';
  }
  function redraw(leadId) {
    doc.querySelectorAll('.jc-card[data-jc-lead="' + leadId + '"]').forEach((el) => {
      const t = el.querySelector('.jc-trash'); if (t) S.trashOpen = t.open;
      const f = el.contains(doc.activeElement) ? doc.activeElement : null, row = f && f.closest('[data-jc-id]');
      const at = f && [row && row.getAttribute('data-jc-id'), f.getAttribute('data-jc')];
      const box = doc.createElement('div');
      box.innerHTML = card(leadId);
      const fresh = box.firstElementChild;
      if (!fresh) { el.remove(); return; }
      el.replaceWith(fresh);
      const b = at && at[1] && fresh.querySelector((at[0] ? '[data-jc-id="' + at[0] + '"] ' : '') + '[data-jc="' + at[1] + '"]');
      if (b) b.focus({ preventScroll: true });
    });
    if (S.open && S.open.leadId === leadId) paintOpen();
  }

  // ═══ picking and sending ═════════════════════════════════════════════
  let input = null;
  function pick(leadId, camera) {
    if (input) input.remove();
    input = doc.createElement('input');
    input.type = 'file'; input.accept = 'video/*'; input.className = 'jc-file'; input.tabIndex = -1;
    if (camera) input.setAttribute('capture', 'environment');
    input.addEventListener('change', () => { const f = input.files && input.files[0]; if (f) add(leadId, f); });
    doc.body.appendChild(input);
    input.click();
  }
  /** The length, or null when this browser cannot read the file (an iPhone's HEVC on a PC, a WebM with no length). */
  function secondsOf(file) {
    return new Promise((resolve) => {
      const v = doc.createElement('video'), url = root.URL.createObjectURL(file);
      const end = (n) => { clearTimeout(t); v.removeAttribute('src'); root.URL.revokeObjectURL(url); resolve(isFinite(n) && n > 0 ? n : null); };
      const t = setTimeout(() => end(NaN), 8000);
      v.preload = 'metadata'; v.muted = true;
      v.onloadedmetadata = () => end(v.duration);
      v.onerror = () => end(NaN);
      v.src = url;
    });
  }
  function newId() {
    const a = new Uint8Array(20); root.crypto.getRandomValues(a);
    return Array.prototype.map.call(a, (n) => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'[n % 56]).join('');
  }
  async function add(leadId, file) {
    const seconds = await secondsOf(file), no = problem(file, seconds);
    const j = { id: newId(), leadId, uid: me(), type: typeOf(file), seconds, takenAtMs: Math.min(Date.now(), Number(file.lastModified) || Date.now()), blob: file, pct: 0, tries: 0, kept: false, state: 'saving' };
    S.jobs[j.id] = j;
    hold();
    if (no) { fail(j, no, true); return j; }
    redraw(leadId);
    if (root.NBDClipStore) j.kept = await root.NBDClipStore.put({ id: j.id, uid: j.uid, leadId, type: j.type, seconds, takenAtMs: j.takenAtMs }, file);
    j.state = 'ready';
    hold(); redraw(leadId); pump();
    return j;
  }
  /** Videos this phone kept from before. */
  async function resume() {
    if (!on() || !root.NBDClipStore || !me()) return;
    for (const r of await root.NBDClipStore.list(me())) {
      if (S.jobs[r.id]) continue;
      S.jobs[r.id] = { id: r.id, leadId: r.leadId, uid: r.uid, type: r.type, seconds: r.seconds, takenAtMs: r.takenAtMs, blob: null, bytes: r.bytes, pct: 0, tries: 0, kept: true, state: 'ready' };
      redraw(r.leadId);
    }
    pump();
  }

  /** While a video would be lost with the page: no reload for an update, and the browser asks before leaving. */
  let held = false;
  const leaving = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
  function hold() {
    const need = Object.keys(S.jobs).some((k) => !S.jobs[k].kept);
    if (need === held) return;
    held = need;
    if (need) root.addEventListener('beforeunload', leaving); else root.removeEventListener('beforeunload', leaving);
    if (root.NBDSafeReload) root.NBDSafeReload[need ? 'hold' : 'release']('video upload');
  }
  function fail(j, words, never) { j.failed = words; j.never = !!never; j.state = 'failed'; redraw(j.leadId); }
  async function finish(j) {
    if (root.NBDClipStore && j.kept) await root.NBDClipStore.remove(j.id);
    delete S.jobs[j.id];
    S.sent[j.id] = Date.now();
    hold();
    await load(j.leadId);
  }

  /** One at a time: two videos sharing a weak signal both fail. */
  async function pump() {
    if (S.running || !on()) return;
    const j = Object.keys(S.jobs).map((k) => S.jobs[k]).find((x) => !x.failed && x.state !== 'saving' && x.uid === me() && !(x.nextAt > Date.now()));
    if (!j) {
      const next = Object.keys(S.jobs).map((k) => S.jobs[k]).filter((x) => !x.failed && x.nextAt > Date.now()).map((x) => x.nextAt);
      clearTimeout(S.wake);
      if (next.length) S.wake = setTimeout(pump, Math.min.apply(null, next) - Date.now() + 50);
      return;
    }
    S.running = true;
    try {
      if (root.navigator.onLine === false) { j.state = 'offline'; j.nextAt = Date.now() + 60000; redraw(j.leadId); }
      else await send(j);
    } catch (e) {
      const code = e && e.code;
      if (passes(code)) { j.tries++; j.state = root.navigator.onLine === false ? 'offline' : 'waiting'; j.nextAt = Date.now() + waitMs(j.tries); redraw(j.leadId); }
      else fail(j, /^storage\//.test(code) ? 'The upload was refused. Try again, or save the video to this phone.' : saidBy(e));
    }
    S.running = false;
    pump();
  }
  async function send(j) {
    j.state = 'up';
    const blob = j.blob || (root.NBDClipStore && await root.NBDClipStore.read(j.id));
    if (!blob) { fail(j, 'This phone could not read the video back. It may be in your phone\'s photos.', true); return; }
    const slot = await clipCall('start', j.leadId, j.id, { contentType: j.type, bytes: blob.size, seconds: j.seconds, takenAtMs: j.takenAtMs });
    if (slot.status !== 'uploading') { await finish(j); return; } // it already arrived
    const m = await import('/assets/vendor/firebase/10.12.2/firebase-storage.js');
    // A Storage handle of its own, so only videos wait hours for the signal: photos keep their 10 minutes, after
    // which the photo queue takes over.
    const main = root.storage || root._storage, app = main && main.app, bucket = app && app.options && app.options.storageBucket;
    const store = bucket && m.getStorage ? m.getStorage(app, 'gs://' + bucket) : main;
    if (store !== main) store.maxUploadRetryTime = 6 * 3600000;
    await new Promise((resolve, reject) => {
      const task = m.uploadBytesResumable(m.ref(store, slot.path), blob, { contentType: j.type });
      // Paused, the upload keeps its place for as long as the page lives; the browser says when the signal is back.
      const off = () => { if (task.pause()) { j.state = 'offline'; redraw(j.leadId); } };
      const back = () => { if (task.resume()) { j.state = 'up'; redraw(j.leadId); } };
      let last = Date.now();
      const watch = setInterval(() => { if (j.state === 'up' && Date.now() - last > 30000) { j.state = 'slow'; tick(j); } }, 10000);
      const end = (fn) => (x) => { clearInterval(watch); root.removeEventListener('offline', off); root.removeEventListener('online', back); fn(x); };
      root.addEventListener('offline', off); root.addEventListener('online', back);
      task.on('state_changed', (s) => {
        const pct = s.totalBytes ? Math.min(99, Math.floor(s.bytesTransferred / s.totalBytes * 100)) : 0;
        if (s.bytesTransferred !== j.sentBytes) { j.sentBytes = s.bytesTransferred; last = Date.now(); if (j.state === 'slow') j.state = 'up'; }
        if (pct !== j.pct) { j.pct = pct; tick(j); }
      }, end(reject), end(resolve));
    });
    j.pct = 100;
    toast('Video uploaded. It takes a minute or two before it plays.', 'success');
    await finish(j);
  }
  function tick(j) {
    doc.querySelectorAll('.jc-card [data-jc-id="' + j.id + '"]').forEach((li) => {
      const b = li.querySelector('.jc-bar'), t = li.querySelector('.jc-stat');
      if (b) b.value = j.pct;
      if (t) t.textContent = upText(j);
    });
  }
  async function toPhone(j) {
    const blob = j.blob || (root.NBDClipStore && await root.NBDClipStore.read(j.id));
    if (!blob) { toast('This phone could not read the video back.', 'error'); return; }
    const ext = Object.keys(BY_NAME).find((k) => BY_NAME[k] === j.type) || 'mp4', name = 'walkthrough-' + new Date(j.takenAtMs).toISOString().slice(0, 10) + '.' + ext;
    const file = new root.File([blob], name, { type: j.type });
    // The share sheet has Save Video on an iPhone; a download link there only opens the video.
    if (root.navigator.canShare && root.navigator.canShare({ files: [file] })) { try { await root.navigator.share({ files: [file] }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    const a = doc.createElement('a'); a.href = root.URL.createObjectURL(file); a.download = name;
    doc.body.appendChild(a); a.click(); a.remove(); setTimeout(() => root.URL.revokeObjectURL(a.href), 60000);
  }

  // ═══ one video, open ═════════════════════════════════════════════════
  function modal() {
    let bg = doc.getElementById('jobClipModal');
    if (!bg) {
      bg = doc.createElement('div'); bg.className = 'modal-bg'; bg.id = 'jobClipModal';
      bg.innerHTML = '<div class="modal jc-modal" role="dialog" aria-modal="true" aria-labelledby="jcTitle"><button type="button" class="modal-close" data-jc="close" aria-label="Close">✕</button><h2 class="jc-title" id="jcTitle"></h2><div class="jc-player"></div><div class="jc-acts"></div><div class="jc-draft" hidden></div></div>';
      doc.body.appendChild(bg);
    }
    return bg;
  }
  async function open(leadId, id) {
    const bg = modal(), c = clipOf(leadId, id);
    if (!c) return;
    const mine = S.open = { leadId, id, still: true, draft: null };
    bg.querySelector('.jc-player').innerHTML = '<p class="jc-note">Loading the video…</p>';
    bg.querySelector('.jc-draft').hidden = true; bg.querySelector('.jc-draft').textContent = '';
    paintOpen();
    const shut = () => { if (S.open === mine) S.open = null; bg.querySelector('.jc-player').textContent = ''; };
    if (root.nbdModal) root.nbdModal.open(bg, { onClose: shut, static: true }); else bg.classList.add('open');
    try {
      const x = await clipCall('link', leadId, id);
      if (S.open !== mine) return;
      const v = doc.createElement('video');
      v.controls = true; v.playsInline = true; v.preload = 'metadata'; v.className = 'jc-video';
      // Asked for this way, the browser lets a frame be copied out. If the file will not load like that, play it plain.
      v.crossOrigin = 'anonymous';
      v.onerror = () => {
        if (S.open !== mine) return;
        if (mine.still) { mine.still = false; v.removeAttribute('crossorigin'); v.src = x.url; paintOpen(); }
        else bg.querySelector('.jc-player').innerHTML = '<p class="jc-note is-bad" role="alert">This video would not play. Close it and open it again.</p>';
      };
      if (x.posterUrl) v.poster = x.posterUrl;
      v.src = x.url;
      bg.querySelector('.jc-player').replaceChildren(v);
    } catch (e) { if (S.open === mine) bg.querySelector('.jc-player').innerHTML = '<p class="jc-note is-bad" role="alert">' + esc(saidBy(e)) + '</p>'; }
  }
  function paintOpen() {
    const o = S.open, c = o && clipOf(o.leadId, o.id), bg = doc.getElementById('jobClipModal');
    if (!c || !bg) return;
    bg.querySelector('.jc-title').textContent = day(c.createdAtMs) + (c.durationSec ? ' · ' + clock(c.durationSec) : '');
    const off = o.busy ? ' disabled' : '';
    bg.querySelector('.jc-acts').innerHTML = (o.still ? '<button type="button" class="btn btn-ghost" data-jc="still"' + off + '>📷 Take a still</button>' : '')
      + (c.hasAudio ? '<button type="button" class="btn btn-ghost" data-jc="voice"' + off + '>' + (o.busy === 'voice' ? 'Writing down what was said…' : 'Draft a note from the voice') + '</button>' : '')
      + '<button type="button" class="btn btn-ghost" data-jc="delete"' + off + '>Delete</button>'
      + '<label class="jc-show"><input type="checkbox" data-jc="show"' + (c.customerVisible ? ' checked' : '') + off + '> <span><b>Show the customer</b><small>They see it on their project page, without sound. Their copy has no location in it.</small></span></label>';
  }
  const busy = async (what, fn) => {
    const o = S.open; if (!o || o.busy) return;
    o.busy = what; paintOpen();
    try { await fn(o); } catch (e) { toast(saidBy(e), 'error'); }
    o.busy = ''; if (S.open === o) paintOpen();
  };

  /** The frame on the screen, saved the way any photo is saved. */
  function still() {
    return busy('still', async (o) => {
      const v = doc.querySelector('#jobClipModal video');
      if (!v || !v.videoWidth || v.readyState < 2) { toast('Play the video first, then take the still.', 'warning'); return; }
      const cv = doc.createElement('canvas'), at = v.currentTime;
      cv.width = v.videoWidth; cv.height = v.videoHeight;
      cv.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92));
      if (!blob) throw new Error('The still could not be made. Try again.');
      const ready = () => root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub;
      if (!ready() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos');
      if (!ready()) throw new Error('The photo tools are still loading. Try again in a moment.');
      await root.PhotoEngine.uploadFromFile(o.leadId, blob, [], 'Still from the walkthrough video, ' + clock(at));
      toast('Still saved with the job\'s photos', 'success');
      if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
    });
  }

  /** What was said, in a box to read and fix. Nothing is saved until Save note. */
  function voice() {
    return busy('voice', async (o) => {
      const a = await clipCall('voice', o.leadId, o.id);
      // The same transcription the mic button uses, with its plan check, limits and off switch. No job id goes with
      // it, because with one it would save the words by itself.
      const r = await call('transcribeVoiceMemo', { audioBase64: a.audioBase64, mimeType: a.mimeType });
      const text = String(r.transcript || '').trim();
      if (S.open !== o) return;
      if (!text) { toast('No words were heard on this video.', 'info'); return; }
      const box = doc.querySelector('#jobClipModal .jc-draft');
      box.innerHTML = '<label for="jcNote">Draft note. Read it and fix it first: names and numbers are often heard wrong.</label><textarea id="jcNote" rows="7" maxlength="6000"></textarea><div class="jc-btns"><button type="button" class="btn btn-orange" data-jc="savenote">Save note</button><button type="button" class="btn btn-ghost" data-jc="dropnote">Discard</button></div>';
      box.hidden = false;
      const t = box.querySelector('textarea'); t.value = text; t.focus();
    });
  }
  function saveNote() {
    return busy('note', async (o) => {
      const box = doc.querySelector('#jobClipModal .jc-draft'), t = box.querySelector('textarea'), text = t ? t.value.trim() : '';
      if (!text) { if (t) t.focus(); return; }
      const u = root._user || {};
      await root.addDoc(root.collection(root.db, 'notes'), { leadId: o.leadId, userId: u.uid, text, createdAt: root.serverTimestamp(), createdBy: u.email || 'Unknown' });
      box.hidden = true; box.textContent = '';
      toast('Note saved', 'success');
    });
  }
  function show(want) {
    return busy('show', async (o) => {
      const c = clipOf(o.leadId, o.id);
      if (want && !(await ask('Show this video to the customer on their project page? They will see it without sound.'))) return;
      const r = await clipCall('share', o.leadId, o.id, { on: want });
      if (c) c.customerVisible = r.on === true;
      toast(r.on ? 'The customer can see this video' : 'The customer can no longer see this video', 'success');
      redraw(o.leadId);
    });
  }
  function close() { const bg = doc.getElementById('jobClipModal'); if (root.nbdModal) root.nbdModal.close(bg); else if (bg) bg.classList.remove('open'); S.open = null; }

  async function act(op, leadId, id, said) {
    try { await clipCall(op, leadId, id); if (said) toast(said, 'success'); } catch (e) { toast(saidBy(e), 'error'); }
    await load(leadId);
  }

  doc.addEventListener('click', async (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-jc]');
    if (!t || t.type === 'checkbox') return;
    const what = t.getAttribute('data-jc'), cardEl = t.closest('.jc-card'), row = t.closest('[data-jc-id]');
    const leadId = cardEl ? cardEl.getAttribute('data-jc-lead') : (S.open && S.open.leadId), id = row ? row.getAttribute('data-jc-id') : (S.open && S.open.id);
    if (what === 'close') return close();
    if (!leadId || !on()) return;
    const j = S.jobs[id];
    if (what === 'record') pick(leadId, true);
    else if (what === 'add') pick(leadId, false);
    else if (what === 'reload') { delete S.lists[leadId]; redraw(leadId); }
    else if (what === 'tophone' && j) toPhone(j);
    else if (what === 'again' && j) {
      if (j.never) { toast(j.failed, 'warning'); return; }
      j.failed = ''; j.state = 'ready'; j.nextAt = 0; redraw(leadId); pump();
    } else if (what === 'drop' && j) {
      if (!(await ask('Discard this video? It has not been uploaded, so this cannot be undone.'))) return;
      if (root.NBDClipStore) await root.NBDClipStore.remove(id);
      delete S.jobs[id]; hold(); redraw(leadId);
    } else if (what === 'open') open(leadId, id);
    else if (what === 'still') still();
    else if (what === 'voice') voice();
    else if (what === 'savenote') saveNote();
    else if (what === 'dropnote') { const b = doc.querySelector('#jobClipModal .jc-draft'); b.hidden = true; b.textContent = ''; }
    else if (what === 'retry') act('retry', leadId, id);
    else if (what === 'restore') act('restore', leadId, id, 'Video put back');
    else if (what === 'delete') {
      const c = clipOf(leadId, id);
      if (!(await ask('Delete this video? You can put it back for 30 days.' + (c && c.customerVisible ? ' The customer stops seeing it now.' : '')))) return;
      close(); act('trash', leadId, id, 'Video deleted');
    } else if (what === 'remove') {
      if (await ask('Remove this video for good, with every copy of it? This cannot be undone.')) act('remove', leadId, id, 'Video removed for good');
    } else if (what === 'original') {
      try { const x = await clipCall('link', leadId, id, { which: 'original' }); const a = doc.createElement('a'); a.href = x.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; doc.body.appendChild(a); a.click(); a.remove(); }
      catch (e) { toast(saidBy(e), 'error'); }
    }
  });
  doc.addEventListener('change', (ev) => { const t = ev.target; if (t && t.getAttribute && t.getAttribute('data-jc') === 'show') { const want = t.checked; t.checked = !want; show(want); } });
  root.addEventListener('online', () => { Object.keys(S.jobs).forEach((k) => { S.jobs[k].nextAt = 0; }); pump(); });

  root.NBDJobClips = Object.assign({ card, load, add, open, resume, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/job-clips.css?v=1');
  if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
  resume();
})(typeof window !== 'undefined' ? window : null);
