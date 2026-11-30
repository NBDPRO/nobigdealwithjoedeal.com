/**
 * measurements-ui.js — the 📏 Measurements and 📸 Progress photos cards.
 * Rules: measurements-logic.js (numbers) and photos-logic.js (metadata strip,
 * pairing). Device-local only:
 *   measurements  localStorage nbd_ds_measurements (not in the synced pages)
 *   photos        IndexedDB nbd_ds_photos, re-encoded JPEG blobs, EXIF/GPS
 *                 stripped before they are stored; never uploaded, no URL
 *
 * Sits under the Progress card on the dashboard and on a day page's Fitness
 * section (load this file BEFORE progress-charts-ui.js so that card stays on
 * top). Delegated listeners only; every value into innerHTML is escaped.
 */
(function () {
  'use strict';
  if (window.NBDMeasureUI) return;
  const M = () => window.NBDMeasure;
  const PH = () => window.NBDPhotos;
  const KEY = 'nbd_ds_measurements';
  const UNIT_KEY = 'nbd_ds_meas_unit';
  const DB = 'nbd_ds_photos';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  // Who is signed in (ds-firebase-sync.js) and which account the phone last settled on (nbd_last_uid).
  const acctUid = () => (window.NBDDsAuth && typeof window.NBDDsAuth.uid === 'function' ? window.NBDDsAuth.uid() : null);
  const lastUid = () => { try { return localStorage.getItem('nbd_last_uid'); } catch (_) { return null; } };
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : new Date().toISOString().slice(0, 10));

  let site = 'waist';
  let pose = 'front';
  let unit = (() => { try { return localStorage.getItem(UNIT_KEY) === 'cm' ? 'cm' : 'in'; } catch (_) { return 'in'; } })();
  let armed = null;          // photo id awaiting a second tap to delete
  let urls = [];
  // What is typed in the Measurements box. Every re-render (the post-load
  // renderDash, the unit / site chips) rebuilds the card, so the text is kept
  // here and written back; a save clears it (audit 2026-10-23).
  let draft = '';

  const list = () => (M() ? M().clean(readJson(KEY, [])) : []);
  // Synced through userSettings since 2026-11-14 (audit #2): the stamp tells the sync this copy is the newer one.
  const save = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch (_) { toastErr('Could not save on this device'); return false; } if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(KEY); return true; };

  /* ---------- measurements ---------- */
  function msHtml() {
    if (!M()) return '';
    const all = list();
    const chips = M().SITES.map((s) => '<button type="button" class="pg-chip' + (s.id === site ? ' on' : '') + '" aria-pressed="' + (s.id === site) + '" data-ms-action="site" data-site="' + esc(s.id) + '">' + esc(s.label) + '</button>').join('');
    const units = ['in', 'cm'].map((u) => '<button type="button" class="pg-chip' + (u === unit ? ' on' : '') + '" data-ms-action="unit" data-unit="' + u + '" aria-pressed="' + (u === unit) + '">' + u + '</button>').join('');
    const t = M().trend(all, site);
    const label = (M().SITES.find((s) => s.id === site) || {}).label || site;
    let big;
    if (!t.count) big = '<div class="wc-meta">No ' + esc(label.toLowerCase()) + ' logged yet. Measure the same spot the same way each time.</div>';
    else {
      let d = '';
      if (t.change != null) {
        const c = M().fromMm(Math.abs(t.change), unit);
        d = ' · <span class="' + (t.change <= 0 ? 'wt-down' : 'wt-up') + '">' + (t.change > 0 ? '▲' : t.change < 0 ? '▼' : '±') + esc(c.toFixed(1)) + ' ' + unit + ' since ' + esc(t.since) + '</span>';
      }
      big = '<div class="wt-big">' + esc(M().fromMm(t.latest, unit).toFixed(1)) + ' <small>' + unit + ' · ' + esc(t.latestDate) + '</small></div><div class="wc-meta">' + t.count + ' reading' + (t.count === 1 ? '' : 's') + d + '</div>';
    }
    const spark = M().sparkline(M().series(all, site), label + ' over time');
    return '<div class="wc-card ms-card" id="msCard"><div class="wc-card-h">📏 Measurements</div>' +
      '<div class="pg-chips">' + chips + '</div>' + big + (spark ? '<div class="ms-chart">' + spark + '</div>' : '') +
      '<div class="ms-row"><input class="ms-in" id="msInput" type="text" inputmode="decimal" autocomplete="off" aria-label="' + esc(label) + ' in ' + unit + '" placeholder="' + esc(label) + ' (' + unit + ')" value="' + esc(draft) + '">' +
      '<button type="button" class="wc-btn ms-save" data-ms-action="save">Log today</button></div>' +
      '<div class="pg-chips">' + units + (t.count ? '<button type="button" class="pg-chip" data-ms-action="undo">Remove latest</button>' : '') + '</div>' +
      '<div class="pg-note">Saved on this phone only. Same time of day, relaxed, tape snug not tight.</div></div>';
  }

  /* ---------- photos (IndexedDB) ---------- */
  function openDb() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no idb'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('photos', { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  const tx = (mode, fn) => openDb().then((db) => new Promise((res, rej) => {
    const t = db.transaction('photos', mode);
    const out = fn(t.objectStore('photos'));
    t.oncomplete = () => { db.close(); res(out && out.result !== undefined ? out.result : undefined); };
    t.onerror = () => { db.close(); rej(t.error); };
    t.onabort = () => { db.close(); rej(t.error); };
  }));
  const allPhotos = () => tx('readonly', (s) => s.getAll());
  const putPhoto = (rec) => tx('readwrite', (s) => s.put(rec));
  const delPhoto = (id) => tx('readwrite', (s) => s.delete(id));

  async function encode(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (_) { bmp = await createImageBitmap(file); }
    const size = PH().fitSize(bmp.width, bmp.height);
    if (!size) throw new Error('bad image');
    const cv = document.createElement('canvas');
    cv.width = size.w; cv.height = size.h;
    cv.getContext('2d').drawImage(bmp, 0, 0, size.w, size.h);
    if (bmp.close) bmp.close();
    let q = 0.85, blob = null;
    while (q >= 0.4) {
      blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', q));
      if (blob && blob.size <= PH().MAX_BYTES) break;
      q -= 0.15;
    }
    if (!blob) throw new Error('encode failed');
    const stripped = PH().stripJpegMetadata(new Uint8Array(await blob.arrayBuffer()));
    if (!stripped) throw new Error('not a jpeg');
    return { blob: new Blob([stripped.out], { type: 'image/jpeg' }), w: size.w, h: size.h };
  }

  async function addPhoto(file) {
    if (!file || !PH()) return;
    try {
      const e = await encode(file);
      const uid = acctUid();
      if (uid && lastUid() !== uid) { toast('Still switching accounts - try again in a moment'); return; }
      const rec = PH().makeRecord({ date: today(), pose, owner: uid, w: e.w, h: e.h, bytes: e.blob.size, blob: e.blob });
      if (!rec) throw new Error('bad record');
      await putPhoto(rec);
      const drop = PH().prune(await allPhotos());
      for (const id of drop) await delPhoto(id);
      // The cap is no longer silent: say what went, and that the first photo of each pose is never one of them.
      toast(drop.length ? 'Photo saved. The phone keeps ' + PH().MAX_PHOTOS + ': ' + drop.length + ' older one' + (drop.length === 1 ? ' was' : 's were') + ' removed (never your first of a pose).' : 'Photo saved on this phone');
    } catch (_) { toastErr('Could not save that photo'); }
    saveOut = null;   // the prepared files no longer match what is stored
    refreshPhotos();
  }

  /* ---------- Save all photos (out of the browser, onto the phone or computer) ---------- */
  // null = closed. Otherwise { busy } while the files are prepared, { error }, or the prepared files:
  // { count, bytes, zip, zipName, batches: [{ files, from, to, dates }], canZip, canImgs }. Prepared on the first tap so the
  // Share / Download taps that follow can act at once (a share sheet only opens straight from a tap).
  let saveOut = null;
  function canShare(files) {
    try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files })); } catch (_) { return false; }
  }
  function saveHtml() {
    if (!saveOut) return '';
    if (saveOut.busy) return '<div class="wc-meta" role="status">Getting your photos ready...</div>';
    if (saveOut.error) return '<div class="wc-meta" role="status">' + esc(saveOut.error) + '</div>';
    if (!saveOut.count) return '<div class="wc-meta" role="status">No photos to save yet.</div>';
    const n = saveOut.count + ' photo' + (saveOut.count === 1 ? '' : 's');
    return '<div class="ms-save-list" role="group" aria-label="Save all photos">' +
      '<div class="ms-save-row"><div class="ms-save-info"><b>All ' + esc(n) + ' in one zip file</b><span class="wc-meta">' + esc(saveOut.zipName) + ' · ' + esc(saveOut.bytes < 1048576 ? Math.max(1, Math.round(saveOut.bytes / 1024)) + ' KB' : (saveOut.bytes / 1048576).toFixed(1) + ' MB') + '</span></div>' +
      '<button type="button" class="wc-btn ms-save-btn ms-save-go" data-ms-action="zip-dl">Download</button>' +
      (saveOut.canZip ? '<button type="button" class="pg-chip ms-save-btn" data-ms-action="zip-sh">Share / Save to Files</button>' : '') + '</div>' +
      (saveOut.canImgs ? saveOut.batches.map((b, i) => '<div class="ms-save-row"><div class="ms-save-info"><b>Photos ' + b.from + ' to ' + b.to + '</b><span class="wc-meta">' + esc(b.dates) + '</span></div>' +
        '<button type="button" class="pg-chip ms-save-btn" data-ms-action="batch-sh" data-i="' + i + '">Share / Save to Photos</button></div>').join('') : '') +
      '<div class="pg-note">The copies are yours to keep anywhere. The photos also stay on this phone.</div></div>';
  }
  function drawSave() { const el = document.getElementById('phSave'); if (el) el.innerHTML = saveHtml(); }
  async function prepareSave() {
    saveOut = { busy: true };
    drawSave();
    let next;
    try {
      const vis = PH().visible(await allPhotos(), acctUid(), lastUid());
      const items = PH().exportList(vis.show);
      const meta = [];
      let bytes = 0;
      for (const it of items) {   // one photo in memory at a time: only its checksum is kept
        const buf = new Uint8Array(await it.photo.blob.arrayBuffer());
        meta.push({ name: it.name, size: buf.length, crc: PH().crc32(buf) });
        bytes += buf.length;
      }
      const frame = PH().zipFrame(meta, new Date());
      const parts = [];
      items.forEach((it, i) => { parts.push(frame.headers[i], it.photo.blob); });
      parts.push(frame.tail);
      const zipName = 'daily-success-photos-' + today() + '.zip';
      const zip = new File(parts, zipName, { type: 'application/zip' });
      const imgs = items.map((it) => new File([it.photo.blob], it.name, { type: 'image/jpeg' }));
      let from = 1;
      const batches = PH().chunk(imgs).map((files, i) => {
        const group = items.slice(i * PH().SHARE_BATCH, i * PH().SHARE_BATCH + files.length);
        const b = { files, from, to: from + files.length - 1, dates: group[0].photo.date + (files.length > 1 ? ' to ' + group[group.length - 1].photo.date : '') };
        from += files.length;
        return b;
      });
      // No photos: nothing is prepared, so a stray Download tap has no file to hand over.
      next = items.length ? { count: items.length, bytes, zip, zipName, batches, canZip: canShare([zip]), canImgs: canShare([imgs[0]]) } : { count: 0 };
    } catch (_) { next = { error: 'Photos are not available in this browser.' }; }
    if (!saveOut || !saveOut.busy) return;   // closed, or a photo was added, while the files were being prepared
    saveOut = next;
    drawSave();
  }
  function downloadZip() {
    if (!saveOut || !saveOut.zip) return;
    try {
      const url = URL.createObjectURL(saveOut.zip);
      const a = document.createElement('a');
      a.href = url; a.download = saveOut.zipName; a.rel = 'noopener'; a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);   // iOS reads the blob late
      toast('Saving ' + saveOut.zipName);
    } catch (_) { toastErr('Download did not start - try Share / Save to Files'); }
  }
  async function shareOut(files, title) {
    if (!files || !files.length) return;
    try { await navigator.share({ files, title }); }
    catch (e) { if (!e || e.name !== 'AbortError') toastErr('Could not open the share sheet'); }
  }

  function phHtml() {
    if (!PH()) return '';
    const chips = PH().POSES.map((p) => '<button type="button" class="pg-chip' + (p.id === pose ? ' on' : '') + '" aria-pressed="' + (p.id === pose) + '" data-ms-action="pose" data-pose="' + esc(p.id) + '">' + esc(p.label) + '</button>').join('');
    return '<div class="wc-card ms-card" id="phCard"><div class="wc-card-h">📸 Progress photos</div>' +
      '<div class="pg-chips">' + chips + '</div>' +
      '<label class="wc-btn ms-add" for="phFile">Add ' + esc(pose) + ' photo</label>' +
      '<input class="ms-file" id="phFile" type="file" accept="image/*" aria-label="Add a ' + esc(pose) + ' progress photo">' +
      '<div id="phBody" class="wc-meta">Loading…</div>' +
      '<button type="button" class="pg-chip ms-saveall" data-ms-action="saveall" aria-expanded="' + !!saveOut + '" aria-controls="phSave">Save all photos</button>' +
      '<div id="phSave">' + saveHtml() + '</div>' +
      '<div class="pg-note">Stays on this phone. Location and camera details are removed before saving; nothing is uploaded. This phone holds the only copy: use Save all photos to keep your own.</div></div>';
  }

  async function fillPhotos() {
    const body = document.getElementById('phBody');
    if (!body || !PH()) return;
    urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
    let photos = [];
    try { photos = await allPhotos(); } catch (_) { body.textContent = 'Photos are not available in this browser.'; return; }
    const vis = PH().visible(photos, acctUid(), lastUid());
    vis.claim.forEach((p) => { putPhoto(Object.assign({}, p, { owner: acctUid() })).catch(() => {}); });   // legacy rows join this account
    photos = vis.show;
    if (!photos.length && vis.hidden) { body.textContent = 'Photos on this phone belong to another account.'; return; }
    const mine = photos.filter((p) => p.pose === pose).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    // Close to the cap: say so before anything is removed, and how to keep copies.
    const near = photos.length >= PH().MAX_PHOTOS - 5 ? '<div class="pg-note ms-cap" role="status">' + photos.length + ' of ' + PH().MAX_PHOTOS + ' photos. When it is full, adding one removes the oldest (never your first of each pose). Save all photos first to keep copies.</div>' : '';
    if (!mine.length) { if (near) body.innerHTML = esc('No ' + pose + ' photos yet.') + near; else body.textContent = 'No ' + pose + ' photos yet.'; return; }
    const img = (p, cls) => { const u = URL.createObjectURL(p.blob); urls.push(u); return '<img class="' + cls + '" src="' + u + '" alt="' + esc(pose) + ' photo from ' + esc(p.date) + '" loading="lazy">'; };
    const pair = PH().firstAndLatest(photos, pose);
    let html = '';
    if (pair) html += '<div class="wc-lbl">Then and now</div><div class="ms-cmp"><figure>' + img(pair.first, 'ms-big') + '<figcaption>' + esc(pair.first.date) + '</figcaption></figure><figure>' + img(pair.latest, 'ms-big') + '<figcaption>' + esc(pair.latest.date) + '</figcaption></figure></div>';
    html += '<div class="wc-lbl">All ' + esc(pose) + ' photos</div><div class="ms-grid">' + mine.map((p) =>
      '<div class="ms-th">' + img(p, 'ms-img') + '<span>' + esc(p.date) + '</span><button type="button" class="pg-chip" aria-label="Delete ' + esc(pose) + ' photo from ' + esc(p.date) + '" data-ms-action="del" data-id="' + esc(p.id) + '">' + (armed === p.id ? 'Tap again to delete' : 'Delete') + '</button></div>').join('') + '</div>';
    body.className = ''; body.innerHTML = html + near;
  }

  function refreshPhotos() { const el = document.getElementById('phCard'); if (el) { el.outerHTML = phHtml(); fillPhotos(); } }
  // Run a re-render; if the Measurements box had focus, give it back with the caret where it was.
  function keepMsFocus(fn) {
    const a = document.activeElement;
    const had = !!(a && a.id === 'msInput');
    const sel = had ? [a.selectionStart, a.selectionEnd] : null;
    const r = fn();
    if (had) {
      const n = document.getElementById('msInput');
      if (n && n !== a) { n.focus(); try { n.setSelectionRange(sel[0], sel[1]); } catch (_) { /* not a text field */ } }
    }
    return r;
  }
  function refreshMs() { const el = document.getElementById('msCard'); if (el) keepMsFocus(() => { el.outerHTML = msHtml(); }); }
  const cardsHtml = () => msHtml() + phHtml();

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-ms-action]');
    if (!t) return;
    const a = t.dataset.msAction;
    if (a === 'site') { site = t.dataset.site; refreshMs(); }
    else if (a === 'unit') { unit = t.dataset.unit === 'cm' ? 'cm' : 'in'; try { localStorage.setItem(UNIT_KEY, unit); } catch (_) { /* per-load only */ } refreshMs(); }
    else if (a === 'save') {
      const inp = document.getElementById('msInput');
      const mm = M().parseEntry(inp && inp.value, unit);
      if (mm == null) { toast('Enter a number like 34.5'); return; }
      if (save(M().upsert(list(), today(), site, mm))) { draft = ''; refreshMs(); toast('Logged'); }
    } else if (a === 'undo') {
      const s = M().series(list(), site); const last = s[s.length - 1];
      if (last && save(M().remove(list(), last.date, site))) refreshMs();
    } else if (a === 'pose') { pose = t.dataset.pose; armed = null; refreshPhotos(); }
    else if (a === 'del') {
      const id = t.dataset.id;
      if (armed !== id) { armed = id; fillPhotos(); return; }
      armed = null; saveOut = null; delPhoto(id).then(refreshPhotos, refreshPhotos);
    }
    else if (a === 'saveall') { if (saveOut) { saveOut = null; refreshPhotos(); } else { saveOut = { busy: true }; refreshPhotos(); prepareSave(); } }
    else if (a === 'zip-dl') downloadZip();
    else if (a === 'zip-sh') { if (saveOut && saveOut.zip) shareOut([saveOut.zip], 'Progress photos'); }
    else if (a === 'batch-sh') { const b = saveOut && saveOut.batches && saveOut.batches[Number(t.dataset.i)]; if (b) shareOut(b.files, 'Progress photos ' + b.from + ' to ' + b.to); }
  });
  // ds-firebase-sync learned who is signed in (or settled the account switch): re-check what may be shown.
  window.addEventListener('nbd-ds-account', () => { refreshPhotos(); });
  document.addEventListener('input', (ev) => { if (ev.target && ev.target.id === 'msInput') draft = ev.target.value; });
  document.addEventListener('change', (ev) => {
    const f = ev.target;
    if (f && f.id === 'phFile' && f.files && f.files[0]) { const file = f.files[0]; f.value = ''; addPhoto(file); }
  });

  /** The Measurements and Progress photos cards on the Dashboard, after the weight card. The one call a Dashboard registry needs. */
  function mountDash() {
    if (window.NBDDash) { window.NBDDash.refresh('measurements'); return; }   // the registry draws it in its place
    const main = document.getElementById('main');
    if (!main || document.getElementById('msCard')) return;
    const box = document.createElement('div');
    box.className = 'ms-dash';
    box.innerHTML = cardsHtml();
    const weight = document.getElementById('wtCard');
    const anchor = weight && weight.parentNode && weight.parentNode.parentNode === main ? weight.parentNode : null;
    main.insertBefore(box, anchor ? anchor.nextSibling : main.firstChild);
    fillPhotos();
  }

  function hook() {
    const origFit = window.buildFitnessSection;
    if (typeof origFit === 'function' && !origFit.__meas) {
      const wrapped = function () { setTimeout(fillPhotos, 0); return cardsHtml() + origFit.apply(this, arguments); };
      Object.keys(origFit).forEach((k) => { wrapped[k] = origFit[k]; });
      wrapped.__meas = true;
      window.buildFitnessSection = wrapped;
    }
    const origDash = window.renderDash;
    // With the Dashboard card registry the cards are one register() line (boot); this wrap is only for a page where dash-registry.js did not load.
    if (!window.NBDDash && typeof origDash === 'function' && !origDash.__meas) {
      const wrappedDash = function () {
        const args = arguments;
        return keepMsFocus(() => {
          const r = origDash.apply(this, args);
          try { mountDash(); } catch (_) { /* the dashboard renders without it */ }
          return r;
        });
      };
      Object.keys(origDash).forEach((k) => { wrappedDash[k] = origDash[k]; });
      wrappedDash.__meas = true;
      window.renderDash = wrappedDash;
    }
  }

  function boot() {
    if (!M()) return;
    hook();
    // The registry's mount (order 74): the two cards in one box; the photos fill in once the box is on the page.
    if (window.NBDDash) window.NBDDash.register('measurements', 74, () => cardsHtml(), { className: 'ms-dash', label: 'Measurements', after: () => fillPhotos() });
    try {
      if (document.getElementById('fit-pb') && typeof window.renderPage === 'function') window.renderPage();
      else if (!window.NBDDash && typeof window.renderDash === 'function' && document.getElementById('main') && !document.getElementById('fit-pb')) window.renderDash();
    } catch (_) { /* the page renders without the cards */ }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDMeasureUI = { cardsHtml, refreshMs, refreshPhotos, mountDash };
})();
