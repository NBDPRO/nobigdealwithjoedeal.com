/**
 * crew-photos.js: the page behind a crew photo link (docs/pro/crew-photos.html, 2026-12-29).
 *
 * No login. The token is the part of the address after the #, so it is in no server log and no referrer; this page
 * sends it only to /api/crew-photos (functions/crew-photo-link.js) and never prints it. It knows the company's name and
 * the street, and shows only the photos picked on this phone since the page opened.
 *
 * Photos go one at a time: made smaller on the phone, sent, and tried again by itself when the signal drops. Each has
 * one id for good, so a retry never adds it twice. The top half is pure: tests/crew-photo-link-page-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  /**
   * What to do after one try. `status` 0 = no answer at all; `code` is the server's.
   * → 'sent' | 'again' (wait, then retry by itself) | 'failed' (their tap retries) | 'bad' (never will) | 'stop' (the link)
   */
  function after(status, code, tries) {
    if (status === 200) return 'sent';
    if (code === 'not_photo' || code === 'too_big') return 'bad';
    if (code === 'full' || code === 'today' || status === 404 || status === 410) return 'stop';
    return tries < 3 ? 'again' : 'failed';
  }
  const waitMs = (status, tries) => (status === 429 ? 20000 : 2000 * tries * tries);
  const many = (n) => n + (n === 1 ? ' photo' : ' photos');

  /** The line over the pictures. */
  function countLine(rows, stopped) {
    const n = (st) => rows.filter((r) => r.st === st).length;
    const sent = n('sent'), failed = n('failed'), open = n('wait') + n('sending');
    if (open) return 'Sending: ' + sent + ' of ' + rows.length + ' done. Keep this page open.';
    if (stopped && failed) return many(sent) + ' sent, ' + failed + ' not sent.';
    if (failed) return many(failed) + ' did not send. Check your signal, then tap Try again.';
    return sent ? (sent === 1 ? 'Your photo is in.' : 'All ' + sent + ' photos are in.') + ' You can add more or close this page.' : 'Nothing was sent.';
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { after, waitMs, countLine };
  if (!root || !root.document) return;

  const doc = root.document, $ = (id) => doc.getElementById(id);
  const token = (root.location.hash || '').slice(1);
  const rows = [];           // { id, file, phase, st: wait|sending|sent|failed|bad, li, label }
  let working = false, stopped = false;

  const say = (text) => { $('cwMsg').textContent = text || ''; $('cwMsg').hidden = !text; };
  const newId = () => Array.from(root.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const sleep = (ms) => new Promise((r) => root.setTimeout(r, ms));

  /** → { status, body }. status 0: no signal, or no answer in time. */
  async function post(body, ms) {
    const ctl = new AbortController(), timer = root.setTimeout(() => ctl.abort(), ms);
    try {
      const res = await root.fetch('/api/crew-photos', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ token }, body)),
        signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    } catch (e) { return { status: 0, body: {} }; }
    finally { root.clearTimeout(timer); }
  }

  function stop(text) { stopped = true; $('cwForm').hidden = true; say(text); }

  async function open() {
    $('cwReload').hidden = true;
    say('Opening the link…');
    const r = await post({ action: 'open' }, 20000);
    if (r.status !== 200) {
      const dead = r.status === 404 || r.status === 410;
      say(dead ? r.body.error : 'The page did not load. Check your signal and try again.');
      $('cwReload').hidden = dead;
      return;
    }
    const b = r.body;
    if (b.company) { $('cwCompany').textContent = b.company; $('cwCompany').hidden = false; }
    if (b.street) { $('cwStreet').textContent = b.street; $('cwStreet').hidden = false; }
    if (b.expiresAt) {
      $('cwFoot').textContent = 'This link works until ' + new Date(b.expiresAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) + '. The photos go straight to the office.';
      $('cwFoot').hidden = false;
    }
    if (b.notice) { stop(b.notice); return; }
    say('');
    $('cwForm').hidden = false;
  }

  // ── one picture ─────────────────────────────────────────────────────────
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = root.URL.createObjectURL(file), img = new Image();
      img.onload = () => resolve({ img, free: () => root.URL.revokeObjectURL(url) });
      img.onerror = () => { root.URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }
  function drawn(img, w, h, crop) {
    const c = doc.createElement('canvas');
    c.width = w; c.height = h;
    const s = crop ? Math.min(img.naturalWidth, img.naturalHeight) : 0;
    if (crop) c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, w, h);
    else c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c;
  }
  /** The photo as the server takes it: 2560 on the long side, JPEG. Drawing it drops the phone's location data here. */
  async function prepare(row) {
    const { img, free } = await loadImage(row.file);
    try { return shrink(row, img); } finally { free(); }
  }
  function shrink(row, img) {
    if (!img.naturalWidth) throw new Error('unreadable');
    if (!row.thumbed) {
      const t = drawn(img, 200, 200, true);
      t.setAttribute('role', 'img'); t.setAttribute('aria-label', 'Photo');
      row.li.replaceChild(t, row.li.firstChild); row.thumbed = true;
    }
    const k = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
    return drawn(img, Math.max(1, Math.round(img.naturalWidth * k)), Math.max(1, Math.round(img.naturalHeight * k))).toDataURL('image/jpeg', 0.85);
  }

  const WORDS = { wait: 'Waiting', sending: 'Sending…', sent: 'Sent ✓', failed: 'Did not send', bad: 'Not a photo we can read' };
  function set(row, st) {
    row.st = st; row.li.className = 'is-' + st; row.label.textContent = WORDS[st];
    const good = rows.filter((r) => r.st !== 'bad'), line = countLine(good, stopped);
    if ($('cwCount').textContent !== line) $('cwCount').textContent = line;
    $('cwCount').className = 'cw-count' + (good.length && good.every((r) => r.st === 'sent') ? ' is-done' : '');
    $('cwBar').max = good.length || 1; $('cwBar').value = good.filter((r) => r.st === 'sent').length;
    $('cwRetry').hidden = stopped || working || !good.some((r) => r.st === 'failed');
  }

  async function send(row) {
    set(row, 'sending');
    let dataUrl;
    try { dataUrl = await prepare(row); } catch (e) { set(row, 'bad'); row.file = null; return; }
    for (let tries = 1; ; tries++) {
      const r = await post({ action: 'upload', uploadId: row.id, phase: row.phase, dataUrl }, 90000);
      const next = after(r.status, r.body.code, tries);
      if (next === 'again') { await sleep(waitMs(r.status, tries)); continue; }
      if (next === 'stop') { stop(r.body.error || 'This link is no longer in use.'); set(row, 'failed'); return; }
      set(row, next);
      if (next !== 'failed') row.file = null;
      return;
    }
  }

  async function work() {
    if (working) return;
    working = true;
    let row;
    while (!stopped && (row = rows.find((r) => r.st === 'wait'))) await send(row);
    working = false;
    if (stopped) rows.filter((r) => r.st === 'wait').forEach((r) => set(r, 'failed'));
    if (rows.length) set(rows[rows.length - 1], rows[rows.length - 1].st);   // the last word on the count and the button
  }

  function add(input) {
    const phase = (doc.querySelector('input[name="cwPhase"]:checked') || {}).value || 'during';
    Array.from(input.files || []).forEach((file) => {
      const li = doc.createElement('li'), ph = doc.createElement('div'), label = doc.createElement('span');
      ph.className = 'cw-ph'; label.className = 'cw-st';
      li.append(ph, label);
      $('cwGrid').prepend(li);
      const row = { id: newId(), file, phase, li, label };
      rows.push(row); set(row, 'wait');
    });
    input.value = '';
    $('cwSent').hidden = !rows.length;
    work();
  }

  ['cwCamera', 'cwFiles'].forEach((id) => $(id).addEventListener('change', (ev) => add(ev.target)));
  $('cwRetry').addEventListener('click', () => { rows.filter((r) => r.st === 'failed').forEach((r) => set(r, 'wait')); work(); });
  $('cwReload').addEventListener('click', open);
  root.addEventListener('hashchange', () => root.location.reload());
  root.addEventListener('beforeunload', (ev) => { if (working) { ev.preventDefault(); ev.returnValue = ''; } });
  open();
})(typeof window !== 'undefined' ? window : null);
