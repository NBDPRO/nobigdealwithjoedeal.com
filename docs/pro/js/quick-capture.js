/**
 * quick-capture.js — NBD Whisper full-screen voice scratchpad (W130)
 *
 * Different surface from the W128 dictate-into-input FAB. This is
 * the "talk for 5 minutes between knocks, get back a structured
 * summary + extracted action items + smart routing" flow.
 *
 * UX:
 *   1. Tap the floating "🎙" capture button (sits above the W128
 *      dictate mic in the bottom-right corner stack)
 *   2. Full-screen modal opens
 *   3. Tap big record button → recording starts (5 min cap)
 *   4. Tap stop → AI summary lands:
 *      - Overview (1-2 sentence plain recap)
 *      - Action items list
 *      - Extracted entities (people, addresses, amounts, dates)
 *      - Category badge
 *   5. Routing buttons at the bottom:
 *      - "Save to lead [picker]" — links the capture to a lead, drops
 *        a note in lead.activity, optionally commits action items as
 *        tasks on that lead.
 *      - "Make these N tasks" — for use after Save-to-lead picks a lead.
 *      - "Just save" — capture lands in users/{uid}/captures/{id}
 *      - "Discard" — dismiss without saving
 *
 * Schema:
 *   users/{uid}/captures/{captureId}:
 *     transcript, summary, linkedLeadId|null, createdAt, archived,
 *     mode: 'quick-capture'
 *
 * Public API:
 *   window.NBDQuickCapture.open()
 *   window.NBDQuickCapture.attachFloatingButton()
 *   window.NBDQuickCapture.review(text, onSaved) - a typed note (NBD OS Pocket) on
 *     this same result screen and writer; onSaved(captureId) after Save writes it.
 *     false (nothing opened) while a voice capture is recording, processing or unsaved
 *
 * Reuses the W129 `dictate` Cloud Function with mode='summarize'.
 */

(function () {
  'use strict';
  if (window.NBDQuickCapture && window.NBDQuickCapture.__sentinel === 'nbd-qc-v1') return;

  const FLOAT_BTN_ID = 'nbd-qc-fab';
  const MODAL_ID = 'nbd-qc-modal';
  const MAX_RECORD_MS = 5 * 60_000; // 5 minutes — long-form scratchpad

  let _stream = null;
  let _recorder = null;
  let _chunks = [];
  let _audioCtx = null;
  let _analyser = null;
  let _animFrame = 0;
  let _maxTimer = 0;
  let _recordingStartMs = 0;
  let _isRecording = false;
  let _isProcessing = false;
  let _currentResult = null; // { transcript, summary }
  let _onSaved; // review()'s caller, told the capture id once Save writes it

  function isSupported() {
    return typeof window.MediaRecorder === 'function'
      && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }
  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(msg, kind) {
    if (typeof window.showToast === 'function') window.showToast(msg, kind || 'info');
  }

  // ─── Floating "Capture" button (sits above the W128 dictate FAB) ─
  function attachFloatingButton() {
    if (!isSupported()) return;
    if (document.getElementById(FLOAT_BTN_ID)) return;
    const btn = document.createElement('button');
    btn.id = FLOAT_BTN_ID;
    btn.type = 'button';
    btn.title = 'Quick Capture (W130) — talk for up to 5 min, get a structured summary';
    btn.setAttribute('aria-label', 'Open Quick Capture');
    btn.style.cssText =
      // W149: same safe-area-inset treatment as the W128 main mic.
      // Stack sits above the W128 FAB (54+10 = 64px clearance), but
      // the size bumps to 48px so the touch target stays above the
      // iOS HIG 44px minimum without collision.
      'position:fixed;' +
      'bottom:calc(84px + env(safe-area-inset-bottom, 0px));' +
      'right:calc(23px + env(safe-area-inset-right, 0px));' +
      'z-index:9999;' +
      'width:48px;height:48px;border-radius:50%;border:none;' +
      'background:#1a1f2e;color:var(--orange, #A14A22);font-size:18px;' +
      'box-shadow:0 4px 16px rgba(0,0,0,0.4);cursor:pointer;' +
      'border:1.5px solid var(--orange, #A14A22);' +
      'display:flex;align-items:center;justify-content:center;' +
      '-webkit-tap-highlight-color:transparent;transition:opacity 160ms ease;';
    btn.innerHTML = '🎙';
    btn.addEventListener('click', open);
    document.body.appendChild(btn);
  }

  // ─── Modal lifecycle ────────────────────────────────────────────
  function open() {
    if (document.getElementById(MODAL_ID)) return;
    const modal = _buildModal();
    document.body.appendChild(modal);
    document.addEventListener('keydown', _escHandler);
    // W134 fix: if the page navigates away while the modal is open
    // (mobile gesture, browser back button, link click, etc.), the
    // keydown listener used to leak — close() was the only path that
    // removed it. pagehide guarantees cleanup regardless of how the
    // page goes away. {once:true} so it self-removes after firing.
    window.addEventListener('pagehide', close, { once: true });
    _offerUnsent();
  }

  function close() {
    if (_isRecording) _stopRecorder();
    _releaseStream();
    const modal = document.getElementById(MODAL_ID);
    if (modal) modal.remove();
    document.removeEventListener('keydown', _escHandler);
    window.removeEventListener('pagehide', close);
    _currentResult = null;
    _onSaved = null;
    _isProcessing = false;
  }

  // A typed note (NBD OS Pocket, 2026-11-09) gets this same result screen and writer.
  function review(text, onSaved) {
    const t = String(text == null ? '' : text).trim().slice(0, 4000);
    // never over a voice capture still in hand: close() would stop and drop the recording,
    // the clip being transcribed, or a summary not yet saved. The caller keeps the note.
    if (!t || _isRecording || _isProcessing || _currentResult?.summary) return false;
    close();
    open();
    document.getElementById('nbd-qc-title').textContent = 'File this note';   // typed, not talked (open() just built it)
    _renderResult(_currentResult = { transcript: t, summary: null });
    _onSaved = onSaved;
    return true;
  }

  // W134 HIGH fix: previously gated on `!_isRecording` — meaning if
  // _stopRecorder() silently failed mid-recording, the user was
  // permanently locked in the modal: the close button is disabled
  // during recording AND the ESC key was blocked. Now ESC always
  // closes; close() itself calls _stopRecorder() if needed before
  // tearing down the modal. Same escape guarantee as nbd-whisper.js.
  function _escHandler(e) {
    if (e.key === 'Escape') close();
  }

  function _buildModal() {
    const wrap = document.createElement('div');
    wrap.id = MODAL_ID;
    wrap.style.cssText =
      'position:fixed;inset:0;z-index:10010;background:rgba(10,20,36,0.92);' +
      'backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);' +
      'display:flex;align-items:center;justify-content:center;padding:20px;' +
      'overflow-y:auto;';

    wrap.innerHTML =
      '<div style="background:#0f1729;border:1px solid #2a3344;border-radius:14px;' +
        'width:100%;max-width:640px;padding:24px;color:#e2e8f0;' +
        'box-shadow:0 20px 60px rgba(0,0,0,0.6);font:inherit;">' +

        // Header
        '<div class="qcx-dflex-aicenter-jcspacebet">' +
          '<div>' +
            '<div class="qcx-fs11px-c94a3b8-ls008em">QUICK CAPTURE</div>' +
            '<div id="nbd-qc-title" class="qcx-fs20px-w700">Talk it out</div>' +
          '</div>' +
          '<button type="button" id="nbd-qc-close" class="qcx-bgtranspar-bdnone-c94a3b8">×</button>' +
        '</div>' +

        // Recording panel
        '<div id="nbd-qc-record-panel" class="qcx-tacenter-p28px18px-bg0a1424">' +
          '<button type="button" id="nbd-qc-record-btn" class="qcx-wd88px-hei88px-r50">🎤</button>' +
          '<div id="nbd-qc-status" class="qcx-mt14px-fs14px-c94a3b8">Tap to start recording (up to 5 minutes)</div>' +
          '<canvas id="nbd-qc-canvas" width="360" height="36" style="display:none;margin:14px auto 0;"></canvas>' +
          '<div id="nbd-qc-timer" style="display:none;margin-top:8px;font-variant-numeric:tabular-nums;font-size:13px;color:#fbbf24;">0:00 / 5:00</div>' +
        '</div>' +

        // Result panel (hidden until processed)
        '<div id="nbd-qc-result" style="display:none;"></div>' +

      '</div>';

    // Wire up
    wrap.querySelector('#nbd-qc-close').addEventListener('click', close);
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap && !_isRecording) close();
    });
    wrap.querySelector('#nbd-qc-record-btn').addEventListener('click', () => {
      if (_isRecording) _stopRecorder();
      else _startRecorder();
    });
    return wrap;
  }

  // ─── Recorder lifecycle ─────────────────────────────────────────
  async function _startRecorder() {
    if (_isRecording) return;
    if (!isSupported()) { toast('Voice not supported on this browser', 'error'); return; }
    try {
      _stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      toast(e && e.name === 'NotAllowedError'
        ? 'Mic access denied — enable in browser settings.'
        : 'Could not access microphone.', 'error');
      return;
    }
    const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    let mimeType = '';
    for (const t of preferred) {
      if (MediaRecorder.isTypeSupported(t)) { mimeType = t; break; }
    }
    try {
      _recorder = mimeType
        ? new MediaRecorder(_stream, { mimeType })
        : new MediaRecorder(_stream);
    } catch (e) {
      _releaseStream();
      toast('Recorder failed to initialize.', 'error');
      return;
    }
    _chunks = [];
    _recorder.addEventListener('dataavailable', (ev) => {
      if (ev.data && ev.data.size > 0) _chunks.push(ev.data);
    });
    _recorder.addEventListener('error', () => {
      toast('Recording error.', 'error');
      _stopRecorder();
    });
    _recorder.addEventListener('stop', _onStop);

    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) {
        _audioCtx = new Ctx();
        const src = _audioCtx.createMediaStreamSource(_stream);
        _analyser = _audioCtx.createAnalyser();
        _analyser.fftSize = 128;
        src.connect(_analyser);
      }
    } catch (_) {}

    _hideRetry();
    _recorder.start(1000);
    _isRecording = true;
    _recordingStartMs = Date.now();
    _showRecordingUI();
    _maxTimer = setTimeout(_stopRecorder, MAX_RECORD_MS);
  }

  function _stopRecorder() {
    if (!_isRecording) return;
    if (_maxTimer) { clearTimeout(_maxTimer); _maxTimer = 0; }
    if (_recorder && _recorder.state !== 'inactive') {
      try { _recorder.stop(); } catch (_) {}
    }
  }

  async function _onStop() {
    _isRecording = false;
    _hideRecordingUI();
    const blob = new Blob(_chunks, { type: (_recorder && _recorder.mimeType) || 'audio/webm' });
    _releaseStream();
    if (!blob || blob.size < 1500) {
      _setStatus('Clip too short — tap to try again.');
      _resetRecordButton();
      return;
    }
    // Wave-1 field #1 (2026-11-14): the clip used to live only in memory, so a
    // failed dictate call (no signal on a roof) threw away up to 5 minutes of
    // talking. Keep it on the phone BEFORE the network call; it is removed
    // only once the server has turned it into a transcript.
    let pendingId = null;
    _setStatus('Processing your capture…');
    _isProcessing = true; // no Retry, record or review() in the gap before the call
    try { pendingId = await _savePending(blob); }
    catch (e) { console.warn('[NBDQuickCapture] could not keep the clip on this phone:', e); }
    await _processClip(blob, pendingId);
  }

  // Send one clip to the server. On failure the clip stays (on the phone when
  // IndexedDB worked, else in memory) and a Retry button is shown.
  async function _processClip(blob, pendingId) {
    _hideRetry();
    _setStatus('Processing your capture…');
    _isProcessing = true;
    try {
      const result = await _summarize(blob);
      if (!result || !result.transcript) {
        // An empty transcript can be a transcription hiccup, not silence: the
        // clip is kept until the rep chooses Retry or Discard.
        _setStatus('No speech detected. The recording is still on this phone: Retry, or Discard it.');
        _showRetry(blob, pendingId);
        _resetRecordButton();
        return;
      }
      await _forgetPending(pendingId);
      _currentResult = result;
      _renderResult(result);
    } catch (e) {
      console.warn('[NBDQuickCapture] processing failed:', e);
      const why = (e && e.message) || 'no connection';
      _setStatus(pendingId
        ? 'Could not process it (' + why + '). Your recording is saved on this phone. Tap Retry when you have signal.'
        : 'Could not process it (' + why + '). Keep this screen open and tap Retry.');
      _showRetry(blob, pendingId);
      _resetRecordButton();
    } finally {
      _isProcessing = false;
    }
  }

  function _hideRetry() {
    const el = document.getElementById('nbd-qc-retry');
    if (el) el.remove();
  }

  // Retry + Discard under the status line. Discard needs a second tap, so a
  // stray tap cannot delete five minutes of audio.
  function _showRetry(blob, pendingId, label) {
    _hideRetry();
    const panel = document.getElementById('nbd-qc-record-panel');
    if (!panel) return;
    const row = document.createElement('div');
    row.id = 'nbd-qc-retry';
    row.className = 'qc-retry-row';
    row.style.cssText = 'display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap;';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.id = 'nbd-qc-retry-btn';
    retry.textContent = label || 'Retry';
    retry.style.cssText = 'min-height:44px;padding:0 18px;border:0;border-radius:8px;background:var(--orange, #A14A22);color:#fff;font-weight:700;';
    retry.addEventListener('click', () => {
      if (_isProcessing || _isRecording) return;
      _processClip(blob, pendingId);
    });
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.id = 'nbd-qc-retry-discard';
    discard.textContent = 'Discard recording';
    discard.style.cssText = 'min-height:44px;padding:0 14px;border:1px solid #2a3344;border-radius:8px;background:transparent;color:#94a3b8;';
    let armed = false;
    discard.addEventListener('click', async () => {
      if (!armed) { armed = true; discard.textContent = 'Tap again to delete it'; return; }
      await _forgetPending(pendingId);
      _hideRetry();
      _setStatus('Tap to start recording (up to 5 minutes)');
    });
    row.appendChild(retry);
    row.appendChild(discard);
    panel.appendChild(row);
  }

  // ─── Unsent clips kept on the phone ─────────────────────────────
  // Records hold an ArrayBuffer, not a Blob: WebKit has a history of Blob
  // references in IndexedDB going unreadable after a restart (see
  // photo-queue-store.js). A write counts only once its transaction commits.
  const PENDING_DB = 'nbd-voice-pending';
  const PENDING_STORE = 'clips';

  function _pendingOpen() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      let req;
      try { req = window.indexedDB.open(PENDING_DB, 1); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PENDING_STORE)) db.createObjectStore(PENDING_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
  }

  async function _pendingTx(mode, fn) {
    const db = await _pendingOpen();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PENDING_STORE, mode);
        let out;
        tx.oncomplete = () => resolve(out);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
        tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
        const r = fn(tx.objectStore(PENDING_STORE));
        if (r) r.onsuccess = () => { out = r.result; };
      });
    } finally {
      try { db.close(); } catch (_) {}
    }
  }

  async function _savePending(blob) {
    const buf = await blob.arrayBuffer();
    const id = 'qc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    await _pendingTx('readwrite', (st) => st.put({
      id, buf, mimeType: blob.type || 'audio/webm', size: blob.size, createdAt: Date.now(),
    }));
    return id;
  }

  async function _listPending() {
    const rows = await _pendingTx('readonly', (st) => st.getAll());
    return (Array.isArray(rows) ? rows : []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  async function _forgetPending(id) {
    if (!id) return;
    try { await _pendingTx('readwrite', (st) => st.delete(id)); }
    catch (e) { console.warn('[NBDQuickCapture] could not clear a sent clip:', e); }
  }

  // On open: a clip that never made it (failed call, reload, dead battery)
  // is offered back before anything new is recorded.
  async function _offerUnsent() {
    let rows = [];
    try { rows = await _listPending(); } catch (_) { return; }
    if (!rows.length || _isRecording || _isProcessing || _currentResult) return;
    if (!document.getElementById(MODAL_ID)) return;
    const first = rows[0];
    const blob = new Blob([first.buf], { type: first.mimeType || 'audio/webm' });
    _setStatus(rows.length === 1
      ? 'You have a voice note that was not sent yet.'
      : 'You have ' + rows.length + ' voice notes that were not sent yet.');
    _showRetry(blob, first.id, 'Send it now');
  }

  function _releaseStream() {
    if (_stream) {
      try { _stream.getTracks().forEach(t => t.stop()); } catch (_) {}
      _stream = null;
    }
    if (_audioCtx) {
      try { _audioCtx.close(); } catch (_) {}
      _audioCtx = null;
    }
    _analyser = null;
    if (_animFrame) {
      cancelAnimationFrame(_animFrame);
      _animFrame = 0;
    }
  }

  // ─── Recording UI ──────────────────────────────────────────────
  function _showRecordingUI() {
    const recordBtn = document.getElementById('nbd-qc-record-btn');
    const canvas = document.getElementById('nbd-qc-canvas');
    const timer = document.getElementById('nbd-qc-timer');
    const closeBtn = document.getElementById('nbd-qc-close');
    if (recordBtn) {
      recordBtn.innerHTML = '⏹';
      recordBtn.style.background = '#ef4444';
      recordBtn.style.boxShadow = '0 8px 24px rgba(239,68,68,0.45)';
    }
    if (canvas) canvas.style.display = 'block';
    if (timer) timer.style.display = 'inline-block';
    // Disable close button mid-record so accidental tap doesn't lose audio.
    if (closeBtn) {
      closeBtn.style.opacity = '0.3';
      closeBtn.style.pointerEvents = 'none';
    }
    _setStatus('Recording — tap stop when done');

    // Draw loop
    const ctx = canvas && canvas.getContext('2d');
    if (!ctx) return;
    const draw = () => {
      if (!_isRecording) return;
      const data = new Uint8Array(_analyser ? _analyser.frequencyBinCount : 0);
      if (_analyser) _analyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const bars = 40;
      const barW = canvas.width / bars - 1;
      for (let i = 0; i < bars; i++) {
        const sample = _analyser
          ? data[Math.floor((i / bars) * data.length)] / 255
          : 0.1 + 0.1 * Math.sin(Date.now() / 220 + i / 3);
        const h = Math.max(2, sample * canvas.height);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(i * (barW + 1), (canvas.height - h) / 2, barW, h);
      }
      const elapsedSec = Math.floor((Date.now() - _recordingStartMs) / 1000);
      const m = Math.floor(elapsedSec / 60);
      const s = elapsedSec % 60;
      if (timer) timer.textContent = m + ':' + String(s).padStart(2, '0') + ' / 5:00';
      _animFrame = requestAnimationFrame(draw);
    };
    draw();
  }

  function _hideRecordingUI() {
    const canvas = document.getElementById('nbd-qc-canvas');
    const timer = document.getElementById('nbd-qc-timer');
    const closeBtn = document.getElementById('nbd-qc-close');
    if (canvas) canvas.style.display = 'none';
    if (timer) timer.style.display = 'none';
    if (closeBtn) { closeBtn.style.opacity = '1'; closeBtn.style.pointerEvents = ''; }
    if (_animFrame) { cancelAnimationFrame(_animFrame); _animFrame = 0; }
  }

  function _resetRecordButton() {
    const recordBtn = document.getElementById('nbd-qc-record-btn');
    if (!recordBtn) return;
    recordBtn.innerHTML = '🎤';
    recordBtn.style.background = 'var(--orange, #A14A22)';
    recordBtn.style.boxShadow = '0 8px 24px rgba(161,74,34,0.45)';
  }

  function _setStatus(msg) {
    const el = document.getElementById('nbd-qc-status');
    if (el) el.textContent = msg;
  }

  // ─── Server pipeline ────────────────────────────────────────────
  async function _blobToBase64(blob) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  async function _summarize(blob) {
    if (!window._functions || !window._httpsCallable) {
      const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = mod.getFunctions();
      window._httpsCallable = mod.httpsCallable;
    }
    const fn = window._httpsCallable(window._functions, 'dictate');
    const audioBase64 = await _blobToBase64(blob);
    const todayLocal = new Date().toLocaleDateString('en-CA', {
      year: 'numeric', month: '2-digit', day: '2-digit',
    });
    const res = await fn({
      audioBase64,
      mimeType: blob.type || 'audio/webm',
      mode: 'summarize',
      todayLocal,
    });
    return res.data || {};
  }

  // ─── Result rendering ───────────────────────────────────────────
  function _renderResult(result) {
    const panel = document.getElementById('nbd-qc-record-panel');
    const resultEl = document.getElementById('nbd-qc-result');
    if (!panel || !resultEl) return;
    panel.style.display = 'none';

    const summary = result.summary || {};
    const overview = summary.overview || result.transcript || '';
    const actionItems = Array.isArray(summary.actionItems) ? summary.actionItems : [];
    const people = Array.isArray(summary.people) ? summary.people : [];
    const addresses = Array.isArray(summary.addresses) ? summary.addresses : [];
    const amounts = Array.isArray(summary.amounts) ? summary.amounts : [];
    const dates = Array.isArray(summary.dates) ? summary.dates : [];
    const category = summary.category || 'other';
    const typed = !result.summary; // a Pocket note: no AI summary, so no category or transcript
    const here = currentCustomer();

    function listChip(label, items) {
      if (!items.length) return '';
      return '<div class="qcx-mb10px">' +
        '<div class="qcx-fs11px-c94a3b8-ttuppercas">' + escHtml(label) + '</div>' +
        '<div class="qcx-dflex-flewrap-gap5px">' +
        items.map(x => '<span class="qcx-dinlinebl-p3px9px-bg1a2540">' + escHtml(x) + '</span>').join('') +
        '</div></div>';
    }

    resultEl.innerHTML =
      '<div class="qcx-bg0a1424-r10px-p16px">' +
        '<div class="qcx-dflex-jcspacebet-aicenter">' +
          '<div class="qcx-fs11px-c94a3b8-ls006em">' + (typed ? 'NOTE' : 'SUMMARY') + '</div>' +
          (typed ? '' : '<div class="qcx-dinlinebl-p3px9px-bgrgba1617">' + escHtml(category) + '</div>') +
        '</div>' +
        '<div class="qcx-fs14px-lh15-mb14px">' + escHtml(overview) + '</div>' +

        (actionItems.length
          ? '<div class="qcx-fs11px-c94a3b8-ttuppercas-2">ACTION ITEMS</div>' +
            '<ul class="qcx-m0014px-pad20px-fs13px">' +
              actionItems.map(t => '<li>' + escHtml(t) + '</li>').join('') +
            '</ul>'
          : '') +

        listChip('People', people) +
        listChip('Addresses', addresses) +
        listChip('Amounts', amounts) +
        listChip('Dates', dates) +

      '</div>' +

      // Routing actions. On a customer page the customer Jo is standing on
      // is the one-tap default (phone audit 2026-10-07 #4: he had to pick
      // the lead he was already on); any other lead stays one tap further.
      (here
        ? '<button type="button" id="nbd-qc-act-here" class="qcx-p11px-bgorange-cfff qc-here-btn">Save to ' + escHtml(here.name) + '</button>'
        : '') +
      '<div class="qcx-dgrid-gtc1fr1fr-gap8px">' +
        '<button type="button" id="nbd-qc-act-save" class="' + (here ? 'qcx-p11px-bg1a2540-cinherit' : 'qcx-p11px-bgorange-cfff') + '">Save capture</button>' +
        '<button type="button" id="nbd-qc-act-link" class="qcx-p11px-bg1a2540-cinherit">' + (here ? 'Link to another lead' : 'Save & link to lead') + '</button>' +
      '</div>' +
      (actionItems.length
        ? '<button type="button" id="nbd-qc-act-tasks" class="qcx-wd100-p11px-bg1a2540">' +
          '+ Make ' + actionItems.length + ' task' + (actionItems.length === 1 ? '' : 's') + (here ? ' for ' + escHtml(here.name) : ' on a lead') + '</button>'
        : '') +
      '<button type="button" id="nbd-qc-act-discard" class="qcx-wd100-p9px-bgtranspar">Discard</button>' +

      // Transcript reveal
      (typed ? '' : '<details class="qcx-mt14px">' +
        '<summary class="qcx-fs11px-c94a3b8-curpointer">Show full transcript</summary>' +
        '<div class="qcx-mt8px-p12px-bg0a1424">' + escHtml(result.transcript || '') + '</div>' +
      '</details>');

    resultEl.style.display = 'block';

    document.getElementById('nbd-qc-act-save').addEventListener('click', () => _saveCapture(null));
    document.getElementById('nbd-qc-act-link').addEventListener('click', () => _showLeadPicker('save'));
    const hereBtn = document.getElementById('nbd-qc-act-here');
    if (hereBtn && here) hereBtn.addEventListener('click', () => _saveCapture(here.id));
    const tasksBtn = document.getElementById('nbd-qc-act-tasks');
    if (tasksBtn) tasksBtn.addEventListener('click', () => (here ? _saveTasksToLead(here.id) : _showLeadPicker('tasks')));
    document.getElementById('nbd-qc-act-discard').addEventListener('click', close);
  }

  // ─── The customer page's own customer ───────────────────────────
  // Only the customer page "stands on" a customer. The dashboard also sets
  // window._customerId / _leadDoc (_stageWindowStateForLead stages them for
  // the document preflight) and never clears them, so on the dashboard they
  // are stale the moment a drawer closes - gate on the page, not the globals.
  function onCustomerPage() {
    const p = (window.location && window.location.pathname) || '';
    return /\/customer(\.html)?\/?$/.test(p);
  }
  function leadName(l) {
    return (((l && l.firstName) || '') + ' ' + ((l && l.lastName) || '')).trim() || (l && l.name) || '';
  }
  function currentCustomer() {
    if (!onCustomerPage()) return null;
    const id = window._customerId;
    if (!id || typeof id !== 'string') return null;
    const doc = (window._leadDoc && (!window._leadDoc.id || window._leadDoc.id === id)) ? window._leadDoc
      : (Array.isArray(window._leads) ? window._leads.find(l => l && l.id === id) : null);
    return { id: id, name: leadName(doc) || 'this customer', address: (doc && doc.address) || '' };
  }
  // Picker rows: the current customer first (once), then the rest; a search
  // filters both. Pure (tests/phone-quick-wins-part2-2026-10-13.test.js).
  function pickerLeads(leads, current, filterText) {
    const q = String(filterText || '').toLowerCase().trim();
    const match = (l) => !q || leadName(l).toLowerCase().includes(q) || String(l.address || '').toLowerCase().includes(q);
    const rest = (Array.isArray(leads) ? leads : []).filter(l => l && l.id && (!current || l.id !== current.id));
    const out = [];
    if (current && match(current)) out.push(Object.assign({}, current, { current: true }));
    return out.concat(rest.filter(match).slice(0, 30));
  }

  // ─── Lead picker (for save-to-lead and make-tasks) ──────────────
  function _showLeadPicker(action) {
    // Use the existing in-memory window._leads cache populated by
    // dashboard.html / customer.html. If it's not loaded yet, show
    // a search-by-name fallback instead.
    const leads = Array.isArray(window._leads) ? window._leads : [];
    const here = currentCustomer();
    const resultEl = document.getElementById('nbd-qc-result');
    if (!resultEl) return;

    const overlay = document.createElement('div');
    overlay.id = 'nbd-qc-picker-overlay';
    overlay.style.cssText =
      'position:absolute;inset:0;background:rgba(10,20,36,0.96);z-index:10;' +
      'border-radius:14px;padding:24px;overflow-y:auto;display:flex;flex-direction:column;';
    overlay.innerHTML =
      '<div class="qcx-dflex-aicenter-jcspacebet-2">' +
        '<div class="qcx-fs14px-w700">' +
          (action === 'tasks' ? 'Pick a lead to add tasks to' : 'Pick a lead to link this capture to') +
        '</div>' +
        '<button type="button" id="nbd-qc-picker-cancel" class="qcx-bgtranspar-bdnone-c94a3b8-2">×</button>' +
      '</div>' +
      '<input type="text" id="nbd-qc-picker-search" placeholder="Search by name or address…" class="qcx-wd100-p10px-r6px">' +
      '<div id="nbd-qc-picker-list" class="qcx-fx1-oveauto-dflex"></div>';

    // Position relative on the panel parent so the overlay can
    // absolutely position over the result.
    const modalContent = document.querySelector('#' + MODAL_ID + ' > div');
    if (modalContent) {
      modalContent.style.position = 'relative';
      modalContent.appendChild(overlay);
    }

    const listEl = overlay.querySelector('#nbd-qc-picker-list');
    const searchEl = overlay.querySelector('#nbd-qc-picker-search');
    overlay.querySelector('#nbd-qc-picker-cancel').addEventListener('click', () => overlay.remove());
    searchEl.focus();

    function render(filterText) {
      const matched = pickerLeads(leads, here, filterText);
      if (matched.length === 0) {
        listEl.innerHTML = '<div class="qcx-c94a3b8-fs13px-p14px">No leads match. Try a different search.</div>';
        return;
      }
      listEl.innerHTML = matched.map(l => {
        const name = leadName(l) || '(no name)';
        const addr = l.address || '';
        return '<button type="button" class="nbd-qc-lead-btn' + (l.current ? ' qc-lead-here' : '') + '" data-lead-id="' + escHtml(l.id) + '" ' +
          (l.current ? 'aria-current="true" ' : '') +
          'style="padding:10px 12px;text-align:left;background:#0f1729;border:1px solid #2a3344;border-radius:6px;color:inherit;cursor:pointer;font-size:13px;">' +
          '<div class="qcx-w600">' + escHtml(name) + (l.current ? ' <span class="qc-here-tag">This customer</span>' : '') + '</div>' +
          '<div class="qcx-c94a3b8-fs12px-mt2px">' + escHtml(addr) + '</div>' +
          '</button>';
      }).join('');
      Array.from(listEl.querySelectorAll('.nbd-qc-lead-btn')).forEach(b => {
        b.addEventListener('click', () => {
          const leadId = b.dataset.leadId;
          overlay.remove();
          if (action === 'tasks') _saveTasksToLead(leadId);
          else _saveCapture(leadId);
        });
      });
    }
    render('');
    searchEl.addEventListener('input', () => render(searchEl.value));
  }

  // ─── Save flows ─────────────────────────────────────────────────
  async function _ensureFirestore() {
    if (window.db && window.collection && window.addDoc && window.serverTimestamp) {
      return {
        db: window.db,
        collection: window.collection,
        addDoc: window.addDoc,
        serverTimestamp: window.serverTimestamp,
        doc: window.doc,
        updateDoc: window.updateDoc,
      };
    }
    const mod = await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js');
    return {
      db: window.db || mod.getFirestore(),
      collection: mod.collection,
      addDoc: mod.addDoc,
      serverTimestamp: mod.serverTimestamp,
      doc: mod.doc,
      updateDoc: mod.updateDoc,
    };
  }

  async function _saveCapture(linkedLeadId) {
    if (!_currentResult) return;
    const uid = window._user?.uid || (window.auth && window.auth.currentUser && window.auth.currentUser.uid);
    if (!uid) {
      toast('Sign in to save captures.', 'error');
      return;
    }
    try {
      const fb = await _ensureFirestore();
      const captureRef = await fb.addDoc(
        fb.collection(fb.db, 'users', uid, 'captures'),
        {
          transcript: _currentResult.transcript || '',
          summary: _currentResult.summary || null,
          linkedLeadId: linkedLeadId || null,
          mode: 'quick-capture',
          archived: false,
          createdAt: fb.serverTimestamp(),
        }
      );

      // If linked to a lead, drop a note in the lead's activity log
      // so the rep + (in the future) team managers see it on the
      // customer-page timeline.
      if (linkedLeadId) {
        try {
          const s = _currentResult.summary;   // null: a typed Pocket note, a Note kept whole
          await fb.addDoc(
            fb.collection(fb.db, 'leads', linkedLeadId, 'activity'),
            {
              userId: uid,
              type: 'note',
              source: 'rep',
              label: s ? 'Voice capture' : 'Note',
              text: s?.overview || _currentResult.transcript?.slice(0, s ? 200 : 4e3) || '',
              captureId: captureRef.id,
              createdAt: fb.serverTimestamp(),
            }
          );
        } catch (actErr) {
          console.warn('[NBDQuickCapture] activity write failed:', actErr.message);
        }
      }

      toast(linkedLeadId ? 'Saved & linked ✓' : 'Capture saved ✓', 'success');
      try { _onSaved?.(captureRef.id); } catch (_) {}
      close();
    } catch (e) {
      console.warn('[NBDQuickCapture] save failed:', e);
      toast('Save failed: ' + (e.message || 'try again'), 'error');
    }
  }

  async function _saveTasksToLead(leadId) {
    if (!_currentResult) return;
    const items = (_currentResult.summary && _currentResult.summary.actionItems) || [];
    if (items.length === 0) return;
    const uid = window._user?.uid || (window.auth && window.auth.currentUser && window.auth.currentUser.uid);
    if (!uid || !leadId) {
      toast('Sign in or pick a lead first.', 'error');
      return;
    }
    try {
      const fb = await _ensureFirestore();
      // Save the capture too (so the user's history retains it).
      const captureRef = await fb.addDoc(
        fb.collection(fb.db, 'users', uid, 'captures'),
        {
          transcript: _currentResult.transcript || '',
          summary: _currentResult.summary || null,
          linkedLeadId: leadId,
          tasksCommitted: items.length,
          mode: 'quick-capture',
          archived: false,
          createdAt: fb.serverTimestamp(),
        }
      );
      // Then add each action item as a task on the lead, skipping one that is
      // already open there or said twice in this capture (CRM-007).
      const _LE = window.NBDLeadEvents;
      let added = 0, tried = 0, skipped = 0;
      const _batch = [];
      for (const text of items) {
        if (typeof text !== 'string' || !text.trim()) continue;
        tried++;
        const _cand = { text: text.trim().slice(0, 200) };
        if (_LE && typeof _LE.openDuplicateIn === 'function') {
          if (_LE.openDuplicateIn(_batch, _cand) || await _LE.findOpenDuplicate(leadId, _cand)) { skipped++; continue; }
          _batch.push(_cand);
        }
        try {
          await fb.addDoc(
            fb.collection(fb.db, 'leads', leadId, 'tasks'),
            {
              text: text.trim().slice(0, 200),
              done: false,
              dueDate: '',
              source: 'voice-capture',
              captureId: captureRef.id,
              createdAt: fb.serverTimestamp(),
            }
          );
          added++;
        } catch (taskErr) {
          console.warn('[NBDQuickCapture] task write failed:', taskErr.message);
        }
      }
      // The capture was written with items.length before any task existed;
      // store what was really committed (review R4, voice capture).
      if (added !== items.length) {
        try { await fb.updateDoc(captureRef, { tasksCommitted: added }); }
        catch (e) { console.warn('[NBDQuickCapture] tasksCommitted update failed:', e && e.message); }
      }
      // Activity log entry summarizing the capture.
      try {
        await fb.addDoc(
          fb.collection(fb.db, 'leads', leadId, 'activity'),
          {
            userId: uid,
            type: 'note',
            source: 'rep',
            label: 'Voice capture → ' + added + ' task' + (added === 1 ? '' : 's'),
            text: _currentResult.summary?.overview || '',
            captureId: captureRef.id,
            createdAt: fb.serverTimestamp(),
          }
        );
      } catch (_) {}

      // Bump lead.updatedAt so stale signals don't trip on a fresh action.
      try {
        const ref = fb.doc(fb.db, 'leads', leadId);
        await fb.updateDoc(ref, { updatedAt: fb.serverTimestamp() });
      } catch (_) {}

      // Real counts: a failed task write is never reported as added, and one
      // already on the lead is said as such, not as a failure.
      tried -= skipped;
      const _dupNote = skipped ? ' (' + skipped + ' already on this customer)' : '';
      if (added === tried && skipped && !added) toast('Those tasks are already on this customer', 'info');
      else if (added === tried) toast('Added ' + added + ' task' + (added === 1 ? '' : 's') + ' ✓' + _dupNote, 'success');
      else if (added === 0) toast('Couldn\'t add the ' + tried + ' task' + (tried === 1 ? '' : 's') + ' — add them by hand on the lead', 'error');
      else toast('Added ' + added + ' of ' + tried + ' tasks — ' + (tried - added) + ' failed, add ' + (tried - added === 1 ? 'it' : 'them') + ' by hand on the lead', 'warning');
      // Tell the kanban + bell to refresh.
      try { window.dispatchEvent(new CustomEvent('nbd:data-refreshed', { detail: { source: 'voice-capture' } })); } catch (_) {}
      close();
    } catch (e) {
      console.warn('[NBDQuickCapture] save-tasks failed:', e);
      toast('Failed to save tasks: ' + (e.message || 'try again'), 'error');
    }
  }

  // ─── Public exports ─────────────────────────────────────────────
  window.NBDQuickCapture = {
    __sentinel: 'nbd-qc-v1',
    isSupported,
    open,
    close,
    review,
    attachFloatingButton,
    _listPending, // tests: unsent clips kept on this phone
    // Pure, for tests (2026-10-13): who "this customer" is, and picker order.
    currentCustomer,
    pickerLeads,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachFloatingButton, { once: true });
  } else {
    setTimeout(attachFloatingButton, 0);
  }
})();
