/**
 * share-photos.js: two ways to get photos that are already taken onto a job (flag shareToCrm, off unless it is
 * switched on; 2026-12-29).
 *
 * 1. Shared from the gallery. The installed app is in the phone's Share list (manifest.json share_target). sw.js keeps
 *    the pictures on the phone and opens the dashboard; this screen shows them and asks which job, nearest and most
 *    recent first. The Share list cannot see the flag, so with it off the screen says sharing is not turned on and drops
 *    the copies. The pictures are never uploaded before a job is picked.
 * 2. A folder of drone photos, on a computer. "From a folder" on a job's Photos tab lists what is in the folder with
 *    each photo's date and how far from the house it was taken, ticks the ones near the house, and adds what is ticked.
 *    The browser hands over the folder once, when it is picked: nothing watches it afterwards.
 *
 * Both save through PhotoEngine's burst path, one photo at a time: held in the durable queue first, uploaded behind it.
 * A shared picture's copy is deleted the moment the queue holds it. A folder feeds a few at a time (FOLDER_AHEAD), so
 * big files never fill the space the camera needs.
 *
 * Loaded by dark-features.js. The top half is pure and require()-able: tests/share-photos-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'shareToCrm';
  const CACHE = 'nbd-shared-v1';
  const KEEP_MS = 60 * 60 * 1000;            // sw.js SHARED_KEEP_MS
  const MAX_BYTES = 15 * 1024 * 1024;        // storage.rules, photos/
  const HOUSE_M = 200, NEAR_M = 800;         // near the house (folder) and a job near the photos (share)
  const FOLDER_AHEAD = 5, STALL_MS = 90000;
  const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', gif: 'image/gif' };

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const plural = (n) => n + ' photo' + (n === 1 ? '' : 's');
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis() || 0;
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = typeof v === 'number' ? v : new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  function point(o) {
    if (!o || o.lat === null || o.lat === undefined || o.lat === '' || o.lng === null || o.lng === undefined || o.lng === '') return null;
    const lat = Number(o.lat), lng = Number(o.lng);
    return isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0) ? { lat, lng } : null;
  }
  /** The picture type the photo store takes, by the file's own type, else by its name (Windows gives HEIC no type). '' if none. */
  function typeOf(name, type) {
    const t = str(type).toLowerCase(), known = Object.keys(TYPES).map((k) => TYPES[k]);
    if (known.indexOf(t) !== -1) return t;
    if (t && t !== 'application/octet-stream') return '';
    const ext = /\.([a-z0-9]+)$/i.exec(str(name));
    return (ext && TYPES[ext[1].toLowerCase()]) || '';
  }
  /** Why this file can't go on a job, or ''. */
  function blocked(f) {
    if (!typeOf(f.name, f.type)) return 'Not a photo';
    if (!f.size) return 'Empty file';
    return f.size >= MAX_BYTES ? 'Too big: ' + Math.ceil(f.size / 1048576) + ' MB, the limit is 15' : '';
  }
  /** Metres as a person says them here. */
  function far(m) {
    const ft = m * 3.28084;
    if (ft < 1000) return Math.max(10, Math.round(ft / 10) * 10) + ' ft';
    const mi = ft / 5280;
    return (mi < 10 ? mi.toFixed(1) : String(Math.round(mi))) + ' mi';
  }
  /** Where a set of photos was taken: the middle one by latitude, so one stray reading does not move it. */
  function middle(points) {
    const p = points.filter(Boolean).sort((a, b) => a.lat - b.lat);
    return p.length ? p[Math.floor((p.length - 1) / 2)] : null;
  }
  const nameOf = (l) => [str(l.firstName), str(l.lastName)].filter(Boolean).join(' ') || str(l.name) || str(l.address).split(',')[0] || 'No name';

  /** Jobs to pick from: near the photos first (closest first), then opened lately, then changed lately. */
  function rankJobs(leads, o) {
    const q = str(o.text).toLowerCase(), recent = o.recent || [];
    return (leads || []).filter((l) => l && l.id && !l.deleted && !l.isDeleted && !l.archived
      && (!q || (nameOf(l) + ' ' + str(l.address)).toLowerCase().indexOf(q) !== -1)).map((l) => {
      const p = point(l), m = o.near && p ? o.meters(o.near, p) : null, at = recent.indexOf(l.id);
      return { id: l.id, name: nameOf(l), address: str(l.address), meters: m, close: m !== null && m <= NEAR_M, seen: at === -1 ? 1e6 : at, t: ms(l.updatedAt) || ms(l.createdAt) };
    }).sort((a, b) => (b.close - a.close) || (a.close ? a.meters - b.meters : 0) || (a.seen - b.seen) || (b.t - a.t)).slice(0, o.max || 30);
  }
  /** Is this very file already on the job? Same size and same moment. */
  const onJob = (it, photos) => (photos || []).some((p) => p && p.fileSize === it.size && it.at && ms(p.capturedAt) === it.at);

  /**
   * Hand photos to the queue, one at a time. Stops at the first one nothing could hold and says which are left.
   * d: save(it) → the engine's outcome, held(it, outcome), waiting() → rows in the queue or null, flush(), online(), sleep(ms),
   * ahead (0 = no limit), progress(held, total).
   */
  async function feed(items, d) {
    const start = d.ahead ? await d.waiting() : null;
    let held = 0, ahead = start === null ? 0 : d.ahead;
    for (let i = 0; i < items.length; i++) {
      for (let left = STALL_MS, last = null; ahead && left > 0 && d.online();) {
        const n = await d.waiting();
        if (n === null || n - start < ahead) break;
        if (last === null || n < last) { last = n; left = STALL_MS; }
        d.flush();
        await d.sleep(1000);
        left -= 1000;
        if (left <= 0) ahead = 0;            // nothing is moving: let the queue itself say when it is full
      }
      let r = null;
      try { r = await d.save(items[i]); } catch (e) { r = null; }
      if (!r || !(r.queued || r.uploaded)) return { held, left: items.slice(i) };
      held++;
      await d.held(items[i], r);
      d.progress(held, items.length);
    }
    return { held, left: [] };
  }

  const api = { FLAG, KEEP_MS, MAX_BYTES, HOUSE_M, typeOf, blocked, far, middle, point, rankJobs, onJob, feed, nameOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDSharePhotos) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const doc = root.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (n) => new Promise((r) => setTimeout(r, n));
  const flagOn = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG));
  const viewer = () => (root._userClaims || {}).role === 'viewer';
  const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);
  const S = { mode: '', items: [], lead: '', text: '', near: null, nearYou: false, busy: '', said: '', left: false, run: 0 };

  async function until(test, limit) {
    for (let t = 0; t < limit; t += 250) { if (test()) return true; await sleep(250); }
    return !!test();
  }
  async function loadEngine() {
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos').catch(() => null);
    return engine();
  }
  function box() {
    let bg = doc.getElementById('sharePhotosModal');
    if (!bg) {
      bg = doc.createElement('div'); bg.className = 'modal-bg'; bg.id = 'sharePhotosModal';
      bg.innerHTML = '<div class="modal sp-modal" role="dialog" aria-modal="true" aria-labelledby="spTitle"><h2 class="sp-title" id="spTitle"></h2><div class="sp-body"></div></div>';
      doc.body.appendChild(bg);
      bg.addEventListener('click', click);
      bg.addEventListener('input', (ev) => { if (ev.target.id === 'spFind') { S.text = ev.target.value; jobs(); } });
    }
    return bg;
  }
  function show(title) {
    const bg = box();
    bg.querySelector('.sp-title').textContent = title;
    if (!bg.classList.contains('open')) { if (root.nbdModal) root.nbdModal.open(bg, { static: true }); else bg.classList.add('open'); }
  }
  function close() {
    S.run++;
    if (S.eye) S.eye.disconnect();
    S.items.forEach((it) => { if (it.thumb) root.URL.revokeObjectURL(it.thumb); });
    S.items = []; S.mode = ''; S.busy = ''; S.said = ''; S.lead = ''; S.text = ''; S.left = false;
    const bg = box();
    if (root.nbdModal) root.nbdModal.close(bg); else bg.classList.remove('open');
    if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
  }
  const btn = (act, label, main) => '<button type="button" class="btn ' + (main ? 'btn-orange' : 'btn-ghost') + '" data-sp="' + act + '">' + esc(label) + '</button>';
  /** A plain line and a way out. */
  function say(title, lines, buttons) {
    show(title);
    box().querySelector('.sp-body').innerHTML = lines.map((l) => '<p class="sp-line">' + esc(l) + '</p>').join('') + '<div class="sp-acts">' + (buttons || btn('close', 'OK', true)) + '</div>';
    const first = box().querySelector('.sp-acts button');
    if (first) first.focus();
  }

  const ticked = () => S.items.filter((it) => it.tick && !it.why);
  function tile(it, i) {
    const note = it.why || (it.dup ? 'Already on this job' : S.mode === 'folder' ? (it.meters === null ? 'No location in the file' : far(it.meters) + ' from the house') : '');
    const day = it.at ? new Date(it.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date';
    return '<button type="button" class="sp-tile' + (it.tick ? ' on' : '') + '" data-sp="tick" data-sp-i="' + i + '" aria-pressed="' + !!it.tick + '"' + (it.why ? ' disabled' : '') + ' aria-label="' + esc(it.name + ', ' + day + (note ? ', ' + note : '')) + '">'
      + '<span class="sp-pic" data-sp-pic="' + i + '">' + (it.thumb ? '<img alt="" src="' + esc(it.thumb) + '">' : esc(it.name)) + '</span><span class="sp-cap"><b>' + esc(day) + '</b>' + (note ? '<span>' + esc(note) + '</span>' : '') + '</span></button>';
  }
  const leadOf = (id) => (id && (root._leads || []).find((l) => l && l.id === id)) || null;
  /** What the main button says and whether it can be pressed. */
  function paintAdd() {
    const n = ticked().length, lead = leadOf(S.lead), b = box().querySelector('[data-sp="add"]');
    b.textContent = S.busy ? 'Adding…' : !lead ? 'Pick a job first' : !n ? 'Tick a photo first' : 'Add ' + plural(n) + ' to ' + nameOf(lead);
    b.disabled = !!(S.busy || !lead || !n);
  }
  function render() {
    const lead = leadOf(S.lead), who = lead ? nameOf(lead) : '', share = S.mode === 'share';
    show(share ? 'Add shared photos to a job' : 'Photos from a folder');
    const house = !share && lead && !point(lead);
    box().querySelector('.sp-body').innerHTML = (S.said ? '<p class="sp-line sp-said" role="status">' + esc(S.said) + '</p>' : '')
      + (share ? '' : '<p class="sp-line">For ' + esc(who) + '. ' + (house ? 'This job has no spot on the map, so distances can\'t be shown. Tick the photos you want.' : 'Photos taken within ' + far(HOUSE_M) + ' of the house are ticked.') + '</p>')
      + (!share && S.skipped ? '<p class="sp-line sp-dim">' + S.skipped + ' other file' + (S.skipped === 1 ? '' : 's') + ' in the folder left out (videos and raw files).</p>' : '')
      + (S.items.length > 1 ? '<div class="sp-row">' + btn('all', 'Tick all') + btn('none', 'Untick all') + '</div>' : '')
      + '<div class="sp-grid' + (share ? ' is-share' : '') + '">' + S.items.map(tile).join('') + '</div>'
      + (share ? '<label class="sp-find" for="spFind">Which job?</label><input type="search" class="sp-input" id="spFind" placeholder="Name or address" autocomplete="off" value="' + esc(S.text) + '"' + (S.busy ? ' disabled' : '') + '><div class="sp-jobs"></div>' : '')
      + '<p class="sp-line sp-busy" role="status">' + esc(S.busy) + '</p>'
      + '<div class="sp-acts"><button type="button" class="btn btn-orange" data-sp="add"></button>'
      + (S.busy ? '' : btn('drop', share ? (S.left ? 'Don\'t add the rest' : 'Don\'t add them') : 'Close')) + '</div>';
    paintAdd();
    if (share) jobs();
    pictures();
  }
  function jobs() {
    const el = box().querySelector('.sp-jobs'), eng = engine();
    if (!el) return;
    let recent = [];
    try { recent = JSON.parse(root.localStorage.getItem('nbd_recent_customers') || '[]').map((x) => (typeof x === 'string' ? x : x && x.id)); } catch (e) { recent = []; }
    const rows = rankJobs(root._leads, { near: S.near, recent, text: S.text, meters: eng && eng._capture.haversineMeters });
    el.innerHTML = rows.map((r) => '<button type="button" class="sp-job' + (r.id === S.lead ? ' on' : '') + '" data-sp="job" data-sp-id="' + esc(r.id) + '" aria-pressed="' + (r.id === S.lead) + '"' + (S.busy ? ' disabled' : '') + '><b>' + esc(r.name) + '</b><span>' + esc(r.address)
      + (r.close ? ' · ' + far(r.meters) + (S.nearYou ? ' from you' : ' from where these were taken') : '') + '</span></button>').join('') || '<p class="sp-line sp-dim">No job with that name or address.</p>';
  }
  /** Small pictures, two at a time, only for tiles on the screen. */
  function pictures() {
    const run = S.run, eng = engine(), els = Array.from(box().querySelectorAll('[data-sp-pic]')), want = [];
    if (!eng || !eng._generateThumbnail) return;
    let lanes = 0;
    const next = async () => {
      if (lanes >= 2) return;
      lanes++;
      while (want.length && run === S.run) {
        const el = want.shift(), it = S.items[Number(el.getAttribute('data-sp-pic'))];
        if (!it || it.why || it.thumb === '') continue;
        if (!it.thumb) { const b = await Promise.resolve(eng._generateThumbnail(it.blob)).catch(() => null); it.thumb = b && run === S.run ? root.URL.createObjectURL(b) : ''; }
        if (it.thumb && el.isConnected) el.innerHTML = '<img alt="" src="' + esc(it.thumb) + '">';
      }
      lanes--;
    };
    const go = (el) => { want.push(el); next(); };
    const todo = els.filter((el) => { const it = S.items[Number(el.getAttribute('data-sp-pic'))]; return it && !it.thumb && it.thumb !== ''; });
    if (S.eye) S.eye.disconnect();
    if (typeof root.IntersectionObserver !== 'function') { todo.forEach(go); return; }
    S.eye = new root.IntersectionObserver((seen) => seen.forEach((e) => { if (e.isIntersecting) { S.eye.unobserve(e.target); go(e.target); } }), { rootMargin: '300px' });
    todo.forEach((el) => S.eye.observe(el));
  }

  async function read(blob, name, key) {
    const type = typeOf(name, blob.type), why = blocked({ name, type: blob.type, size: blob.size });
    const it = { key, name, size: blob.size, why, blob: type && blob.type !== type ? blob.slice(0, blob.size, type) : blob, at: 0, geo: null, meters: null, tick: false, dup: false };
    if (!why) {
      const x = await import('/pro/js/photo-exif.js?v=1').then((m) => m.readPhotoExif(blob).then((raw) => m.exifToPhotoFields(raw, Date.now()))).catch(() => null);
      if (x && x.capturedAtSource === 'exif') it.at = x.capturedAt;
      it.geo = point(x && x.geoLocation);
    }
    return it;
  }

  // ── shared from the gallery ─────────────────────────────────────────────
  const LATER = ['The photos are waiting on this phone for an hour. Open NBD Pro again when you have signal and pick the job then.'];
  const drop = (key) => root.caches.open(CACHE).then((c) => c.delete(key)).catch(() => {});
  const dropAll = () => root.caches.delete(CACHE).catch(() => {});
  async function held() {
    if (!root.caches || !(await root.caches.has(CACHE))) return [];
    const c = await root.caches.open(CACHE), out = [];
    for (const req of await c.keys()) {
      const m = /__shared__\/(\d+)-/.exec(req.url);
      if (!m || Date.now() - Number(m[1]) > KEEP_MS) { await c.delete(req); continue; }
      const res = await c.match(req);
      if (res) out.push(await read(await res.blob(), decodeURIComponent(res.headers.get('X-NBD-Name') || '') || 'Photo', req.url));
    }
    return out;
  }
  /** Where the phone is, only if it was already allowed to say: this screen never asks. */
  async function here() {
    try {
      if ((await root.navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return null;
      return await new Promise((r) => root.navigator.geolocation.getCurrentPosition((p) => r(point({ lat: p.coords.latitude, lng: p.coords.longitude })), () => r(null), { timeout: 4000, maximumAge: 120000 }));
    } catch (e) { return null; }
  }
  async function shared() {
    let how = '';
    try {
      const q = new URLSearchParams(root.location.search);
      how = q.get('shared') || '';
      if (how) { q.delete('shared'); const s = q.toString(); root.history.replaceState(null, '', root.location.pathname + (s ? '?' + s : '') + root.location.hash); }
    } catch (e) { /* the address stays as it is */ }
    if (how === 'none') return say('No photos came through', ['Nothing was added. Share them again from the gallery.']);
    if (how === 'failed') return say('Those photos did not fit', ['This phone had no room to hand them over, so nothing was added. They are still in your gallery. Share fewer at a time.']);
    // Without ?shared= they were left from a share that was cut off, by a sign-in say. Every way out below says so.
    if (!how && !(root.caches && await root.caches.has(CACHE) && (await (await root.caches.open(CACHE)).keys()).length)) return;
    // The last login on this phone has to be settled first: another person's shared photos are dropped on the switch
    // (dashboard-bootstrap.module.js records nbd_last_uid once that is done).
    const mine = () => { try { return !!(root._user && root._user.uid && root.localStorage.getItem('nbd_last_uid') === root._user.uid); } catch (e) { return false; } };
    if (!(await until(mine, 60000))) return;     // signed out: the login page is up. They wait, an hour at most.
    if (!(await until(() => root.NBDFlags && root.NBDFlags.isLoaded(), 30000))) return say('No signal yet', LATER);
    if (!flagOn()) {
      await dropAll();
      say('Sharing photos into NBD Pro isn\'t turned on yet', ['Nothing was added to a job, and no copy was kept. Your photos are still in your gallery.', 'To add them now, open the job, then Photos, then Upload.']);
      return;
    }
    if (viewer()) { await dropAll(); say('Your login can\'t add photos', ['It can look but not change anything. Nothing was added. Your photos are still in your gallery.']); return; }
    const run = ++S.run;
    say('Getting your photos', ['One moment.'], ' ');
    const [items] = await Promise.all([held().catch(() => []), loadEngine(), until(() => root._leadsLoaded === true, 20000)]);
    if (run !== S.run) return;
    if (!items.length) { say('Those photos aren\'t on this phone any more', ['Shared photos are kept for an hour, and dropped when somebody else signs in. Nothing was added. Share them again from the gallery.']); return; }
    if (!engine()) return say('No signal yet', LATER);
    items.forEach((it) => { it.tick = !it.why; });
    S.mode = 'share'; S.items = items; S.lead = ''; S.near = middle(items.map((it) => it.geo)); S.nearYou = false;
    render();
    if (S.near) return;
    const me = await here();
    if (me && run === S.run && !S.busy) { S.near = me; S.nearYou = true; jobs(); }
  }

  // ── a folder, on a computer ─────────────────────────────────────────────
  const canFolder = () => flagOn() && !viewer() && 'webkitdirectory' in doc.createElement('input') && !!(root.matchMedia && root.matchMedia('(hover: hover) and (pointer: fine)').matches);
  const button = (id) => (id && canFolder() ? '<button type="button" class="cph-btn" data-sp-folder="' + esc(id) + '">From a folder (drone photos)</button>' : '');
  function pick(id) {
    const inp = doc.createElement('input');
    inp.type = 'file'; inp.webkitdirectory = true; inp.multiple = true;
    inp.addEventListener('change', () => folder(id, Array.from(inp.files || [])));
    inp.click();
  }
  async function folder(id, files) {
    const lead = leadOf(id);
    if (!lead || !files.length) return;
    // Mac and camera leftovers (._ and dot files) are not worth a word.
    const real = files.filter((f) => f.name.charAt(0) !== '.'), pics = real.filter((f) => typeOf(f.name, f.type));
    const run = ++S.run;
    if (!pics.length) return say('No photos in that folder', ['It has ' + real.length + ' file' + (real.length === 1 ? '' : 's') + ', none of them photos. Pick the folder the pictures are in. On a DJI card that is usually DCIM.']);
    say('Reading the folder', ['0 of ' + pics.length], btn('close', 'Stop'));
    const cache = root.NBDPhotoCache;
    const [eng] = await Promise.all([loadEngine(), cache && !cache.isLoaded(id) ? Promise.resolve(cache.ensure([id])).catch(() => null) : null]);
    if (run !== S.run) return;
    if (!eng) return say('No signal yet', ['The photo tools did not load. Nothing was added. Try again in a moment.']);
    const items = [], home = point(lead), on = (root._photoCache || {})[id];
    let at = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (at < pics.length && run === S.run) {
        const it = await read(pics[at++], pics[at - 1].name, null);
        it.meters = it.geo && home ? eng._capture.haversineMeters(it.geo, home) : null;
        it.dup = onJob(it, on);
        it.tick = !it.why && !it.dup && it.meters !== null && it.meters <= HOUSE_M;
        items.push(it);
        const line = run === S.run && box().querySelector('.sp-line');
        if (line) line.textContent = items.length + ' of ' + pics.length;
      }
    }));
    if (run !== S.run) return;
    items.sort((a, b) => (b.at - a.at) || (a.name < b.name ? -1 : 1));
    S.mode = 'folder'; S.items = items; S.lead = id; S.skipped = real.length - pics.length;
    render();
  }

  // ── adding ──────────────────────────────────────────────────────────────
  async function add() {
    const items = ticked(), id = S.lead, eng = engine(), store = root.NBDPhotoQueueStore, share = S.mode === 'share', run = S.run;
    if (S.busy || !items.length || !id || !eng) return;
    const lead = leadOf(id), who = lead ? nameOf(lead) : 'the job';
    S.busy = '0 of ' + items.length + '. Keep this page open until it finishes.'; S.said = '';
    render();
    const stay = (ev) => { ev.preventDefault(); ev.returnValue = ''; };
    root.addEventListener('beforeunload', stay);
    let out, memory = false;
    try {
      out = await feed(items, {
        ahead: share ? 0 : FOLDER_AHEAD,
        save: (it) => eng._burst.saveBurstShot(it.blob, id, null),
        // A photo held in memory only (no storage on this phone) keeps its shared copy until the hour is up.
        held: async (it, r) => { it.gone = true; if (it.key && (r.durable || r.uploaded)) await drop(it.key); else memory = memory || !!it.key; },
        waiting: async () => (store ? store.count() : null),
        flush: () => { eng.flushUploadQueue({ quiet: true }); },
        online: () => root.navigator.onLine !== false,
        sleep,
        progress: (n, total) => {
          S.busy = n + ' of ' + total + '. Keep this page open until it finishes.';
          const line = run === S.run && box().querySelector('.sp-busy');
          if (line) line.textContent = S.busy;
        },
      });
    } finally { root.removeEventListener('beforeunload', stay); }
    S.busy = '';
    if (out.left.length) {
      S.items = S.items.filter((it) => !it.gone); S.left = true;
      S.said = (out.held ? plural(out.held) + ' added to ' + who + '. ' : '') + plural(out.left.length) + ' could not be held yet, because this device\'s photo space is full or not working. Let some upload, then press Add again.';
      return render();
    }
    if (share && !memory) await dropAll();
    const rest = S.items.filter((it) => !it.gone && !it.why).length;
    say(plural(out.held) + ' on ' + who + '\'s job', ['They upload on their own, even with no signal.' + (share && rest ? ' The ' + (rest === 1 ? 'one' : rest) + ' you left out ' + (rest === 1 ? 'was' : 'were') + ' not kept here.' : '')],
      (share ? btn('open', 'Open the job', true) : '') + btn('close', 'Done', !share));
  }

  async function click(ev) {
    const t = ev.target.closest && ev.target.closest('[data-sp]');
    if (!t || t.hasAttribute('disabled')) return;
    const what = t.getAttribute('data-sp');
    if (what === 'close') close();
    else if (what === 'open') { const id = S.lead; close(); if (typeof root.openCardDetailModal === 'function') root.openCardDetailModal(id); }
    else if (S.busy) return;
    else if (what === 'drop') { if (S.mode === 'share') await dropAll(); close(); }
    else if (what === 'job') {
      S.lead = t.getAttribute('data-sp-id');
      box().querySelectorAll('.sp-job').forEach((b) => { const on = b.getAttribute('data-sp-id') === S.lead; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      paintAdd();
    } else if (what === 'tick') {
      const it = S.items[Number(t.getAttribute('data-sp-i'))];
      it.tick = !it.tick; t.classList.toggle('on', it.tick); t.setAttribute('aria-pressed', String(it.tick));
      paintAdd();
    }
    else if (what === 'all' || what === 'none') { S.items.forEach((it) => { it.tick = what === 'all' && !it.why && !it.dup; }); render(); }
    else if (what === 'add') await add();
  }
  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-sp-folder]');
    if (t) pick(t.getAttribute('data-sp-folder'));
  });

  if (root.ScriptLoader) root.ScriptLoader.load('css/share-photos.css?v=1');
  root.NBDSharePhotos = Object.assign({ button, folder, shared, _s: S }, api);
  if (root.CustomerPhotoHub && flagOn()) root.CustomerPhotoHub.refresh();
  root.addEventListener('nbd:flags-loaded', () => { if (root.CustomerPhotoHub && flagOn()) root.CustomerPhotoHub.refresh(); });
  shared();
})(typeof window !== 'undefined' ? window : null);
