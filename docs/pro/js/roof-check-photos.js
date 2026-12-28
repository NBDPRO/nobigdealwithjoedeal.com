/**
 * roof-check-photos.js: a guided list of the photos a roof check needs (flag roofCheckPhotos, off unless it is
 * switched on; 2026-12-28).
 *
 * On the job's Photos tab, under Take photo: one card with how many parts have photos and what is missing. It
 * opens the list: the house, each slope, the lines where slopes meet and end, the parts on the roof, gutters
 * and trim, other roofs, and inside. Shoot opens the usual camera (photo-engine.js, burst: the camera stays
 * open, every shot is held on the phone first) with the part named on the screen, and each shot is saved with
 * that part's tag and location. Nothing is asked after the shot.
 *
 * A roof in good shape gets the same photos. A photo saved from here carries only WHERE it was taken, never a
 * condition and never a cause.
 *
 * What counts: any photo on the job with the part's tag, or with that location picked in Photo Review. A guess
 * the AI made does not count until the rep accepts it. The rep moves on by pressing Next, never by itself: an
 * extra shot of the chimney filed as a skylight is worse than one more tap.
 *
 * Nothing here blocks a stage, an estimate or a report. Saved on the lead: roofCheckList { skip: { part: true },
 * since, at, by }. `skip` is "Not on this roof"; `since` is set by Start a new check, and photos from before it
 * stay on the job but stop counting here.
 *
 * Loaded by dark-features.js only with the flag on. The top half is pure and require()-able:
 * tests/roof-check-photos-2026-12-28.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'roofCheckPhotos';
  const NOT_HERE = 'Not on this roof';
  // id = the photo tag. The older ones are photo-engine.js TAG_CATEGORIES.location, so photos already tagged
  // count. `label` is saved as the photo's location, spelled as Photo Review spells it.
  const GROUPS = [
    { name: 'The house', parts: [
      { id: 'house_front', label: 'Front of House', tip: 'The whole front from the street, with the roof in view.', no: '' }] },
    { name: 'Slopes', parts: [
      { id: 'front_slope', label: 'Front Slope', need: 2, tip: 'One of the whole slope, one up close.' },
      { id: 'back_slope', label: 'Back Slope', need: 2, tip: 'One of the whole slope, one up close.' },
      { id: 'left_slope', label: 'Left Slope', need: 2, tip: 'Left as you face the house. One wide, one up close.' },
      { id: 'right_slope', label: 'Right Slope', need: 2, tip: 'Right as you face the house. One wide, one up close.' }] },
    { name: 'Edges and lines', parts: [
      { id: 'ridge', label: 'Ridge', tip: 'Along the top, with the caps in view.' },
      { id: 'hip', label: 'Hip', tip: 'The outside corners where two slopes meet.' },
      { id: 'valley', label: 'Valley', tip: 'The inside corners where water runs together.' },
      { id: 'eave', label: 'Eave', tip: 'The bottom edge, with the drip edge in view.' },
      { id: 'rake', label: 'Rake', tip: 'The slanted side edge.' }] },
    { name: 'Parts on the roof', parts: [
      { id: 'pipe_boot', label: 'Pipe Boot', tip: 'Every pipe, close enough to see the collar.' },
      { id: 'vent', label: 'Vent', tip: 'Roof vents, ridge vent and turbines.' },
      { id: 'chimney', label: 'Chimney', tip: 'All sides, with the flashing.' },
      { id: 'skylight', label: 'Skylight', tip: 'The frame and the flashing around it.' },
      { id: 'wall_flashing', label: 'Wall Flashing', tip: 'Where the roof meets a wall.' },
      { id: 'flat_section', label: 'Flat Section', tip: 'Any low slope or flat part.' }] },
    { name: 'Gutters and trim', parts: [
      { id: 'gutter', label: 'Gutter', tip: 'Each run, and what is in it.' },
      { id: 'downspout', label: 'Downspout', tip: 'Top to bottom.' },
      { id: 'soffit', label: 'Soffit', tip: 'Under the overhang, with any vents.' },
      { id: 'fascia', label: 'Fascia', tip: 'The board behind the gutter.' }] },
    { name: 'Other roofs', parts: [
      { id: 'garage', label: 'Garage', tip: 'A garage or shed with its own roof.', no: 'None here' },
      { id: 'porch', label: 'Porch', tip: 'A porch or a bump-out with its own roof.', no: 'None here' }] },
    { name: 'Inside', parts: [
      { id: 'attic', label: 'Attic', tip: 'The underside of the deck and the insulation.', no: 'Not needed' },
      { id: 'interior_ceiling', label: 'Interior', tip: 'Ceilings under the roof.', no: 'Not needed' }] },
  ];
  const PARTS = GROUPS.reduce((all, g) => all.concat(g.parts.map((p) => Object.assign({ need: 1, no: NOT_HERE, group: g.name }, p))), []);
  const partOf = (id) => PARTS.find((p) => p.id === id) || null;

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const slug = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis() || 0;
    if (typeof v.toDate === 'function') return v.toDate().getTime() || 0;
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const n = typeof v === 'number' ? v : new Date(v).getTime();
    return isFinite(n) ? n : 0;
  }
  // When it reached the phone. capturedAt can be the picture's own date, so it is last.
  const takenAt = (p) => ms(p.deviceCapturedAt) || ms(p.createdAt) || ms(p.uploadedAt) || ms(p.timestamp) || ms(p.capturedAt);

  /** Does this photo show this part? By tag, or by the location the rep picked. */
  function shows(photo, id) {
    const p = partOf(id);
    if (!p || !photo) return false;
    return (Array.isArray(photo.tags) && photo.tags.some((t) => slug(t) === id)) || [id, slug(p.label)].indexOf(slug(photo.location)) !== -1;
  }
  /** How many photos each part has, since the day the check was started. */
  function tally(photos, since) {
    const from = ms(since), out = {};
    const list = (Array.isArray(photos) ? photos : []).filter((p) => p && p.deleted !== true && p.isDeleted !== true && (!from || takenAt(p) >= from));
    PARTS.forEach((p) => { out[p.id] = list.filter((x) => shows(x, p.id)).length; });
    return out;
  }
  /** The list as it stands. A part with photos is never "not on this roof". */
  function build(counts, check) {
    const skip = (check && check.skip) || {}, c = counts || {};
    const rows = PARTS.map((p) => {
      const n = Math.max(0, Math.floor(Number(c[p.id]) || 0));
      const off = !n && !!p.no && skip[p.id] === true;
      return { id: p.id, label: p.label, group: p.group, tip: p.tip, need: p.need, no: p.no, count: n, off, done: !off && n >= p.need, missing: !off && n < p.need };
    });
    const on = rows.filter((r) => !r.off), missing = rows.filter((r) => r.missing);
    return { rows, total: on.length, done: on.length - missing.length, missing };
  }
  /** The next part still missing after this one, going round to the top. */
  function nextOf(view, id) {
    const at = view.rows.findIndex((r) => r.id === id), n = view.rows.length;
    for (let i = 1; i <= n; i++) { const r = view.rows[(at + i + n) % n]; if (r.missing && r.id !== id) return r.id; }
    return '';
  }
  const statusOf = (r) => (r.off ? r.no : r.missing ? (r.count ? r.count + ' of ' + r.need : 'Missing') : r.count + ' photo' + (r.count === 1 ? '' : 's'));

  const api = { FLAG, GROUPS, PARTS, partOf, shows, tally, build, nextOf, statusOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDRoofCheck) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const doc = root.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG)) && (root._userClaims || {}).role !== 'viewer';
  const leadOf = (id) => (root._leads || []).find((l) => l && l.id === id) || null;
  const nameOf = (l) => [str(l.firstName), str(l.lastName)].filter(Boolean).join(' ') || str(l.address).split(',')[0] || 'this job';
  const S = { lead: '', failed: false, base: {}, shots: {}, cam: null };

  const checkOf = (id) => (leadOf(id) || {}).roofCheckList || {};
  const cached = (id) => tally((root._photoCache || {})[id], checkOf(id).since);
  /** Photos on the job, or, right after a shoot, the ones still on their way up from this phone. */
  function counts(id) {
    const c = cached(id);
    if (S.lead === id) PARTS.forEach((p) => { c[p.id] = Math.max(c[p.id], (S.base[p.id] || 0) + (S.shots[p.id] || 0)); });
    return c;
  }
  const view = (id) => build(counts(id), checkOf(id));
  const loaded = (id) => !root.NBDPhotoCache || root.NBDPhotoCache.isLoaded(id);

  /** The card on the Photos tab (customer-photo-hub.js draws it). */
  function card(id) {
    if (!on() || !leadOf(id)) return '';
    const v = view(id), wait = !loaded(id), names = v.missing.map((r) => r.label);
    return '<div class="rc-card"><div class="rc-card-t"><b>Roof check photos</b><span>' + (wait ? 'Loading photos…' : v.done + ' of ' + v.total + ' parts have photos') + '</span></div>'
      + (wait ? '' : '<div class="rc-card-m">' + (names.length ? 'Missing: ' + esc(names.slice(0, 4).join(', ')) + (names.length > 4 ? ' and ' + (names.length - 4) + ' more' : '') : 'Every part on the list has photos.') + '</div>')
      + '<button type="button" class="cph-btn" data-rc="open" data-rc-lead="' + esc(id) + '">Open the list</button></div>';
  }

  function rowHtml(r) {
    return '<li class="rc-row' + (r.missing ? ' is-missing' : r.off ? ' is-off' : ' is-done') + '" data-rc-part="' + r.id + '"><div class="rc-what"><b>' + esc(r.label) + '</b>'
      + '<span class="rc-tip">' + esc(r.tip) + '</span><span class="rc-stat">' + (r.done ? '✓ ' : '') + esc(statusOf(r)) + '</span></div>'
      + '<div class="rc-btns">' + (r.off ? '<button type="button" class="btn btn-ghost" data-rc="back">Put it back</button>'
        : '<button type="button" class="btn ' + (r.missing ? 'btn-orange' : 'btn-ghost') + '" data-rc="shoot" aria-label="Shoot ' + esc(r.label) + '">📷 Shoot</button>'
          + (!r.count && r.no ? '<button type="button" class="btn btn-ghost" data-rc="skip" aria-label="' + esc(r.label + ': ' + r.no) + '">' + esc(r.no) + '</button>' : '')) + '</div></li>';
  }
  function render() {
    const bg = doc.getElementById('roofCheckModal'), l = leadOf(S.lead);
    if (!bg || !l) return;
    const v = view(S.lead), since = ms(checkOf(S.lead).since), ready = loaded(S.lead);
    const box = bg.querySelector('.rc-body'), top = bg.querySelector('.modal').scrollTop;
    const mine = doc.activeElement && box.contains(doc.activeElement) ? doc.activeElement : null;
    const spot = mine && mine.closest('[data-rc-part]') ? [mine.closest('[data-rc-part]').getAttribute('data-rc-part'), mine.getAttribute('data-rc')] : null;
    bg.querySelector('.rc-for').textContent = nameOf(l);
    box.innerHTML = !ready ? '<p class="rc-sum">' + (S.failed ? 'The photos on this job did not load, so the list cannot say what is missing. Check the connection and open it again.' : 'Loading the photos on this job…') + '</p>'
      : '<p class="rc-sum"><b>' + v.done + ' of ' + v.total + '</b> parts have photos' + (v.missing.length ? ', ' + v.missing.length + ' still missing.' : '. Nothing is missing.') + '</p>'
        + '<p class="rc-note">Take the same photos when the roof is in good shape. Sound parts count too.' + (since ? ' Counting photos since ' + esc(new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })) + '.' : '') + '</p>'
        + (v.missing.length ? '<button type="button" class="btn btn-orange rc-go" data-rc="next">📷 Shoot what is missing</button>' : '')
        + GROUPS.map((g) => '<h3 class="rc-h">' + esc(g.name) + '</h3><ul class="rc-list">' + v.rows.filter((r) => r.group === g.name).map(rowHtml).join('') + '</ul>').join('')
        + '<button type="button" class="btn btn-ghost rc-new" data-rc="new">Start a new check</button>';
    bg.querySelector('.modal').scrollTop = top;
    if (spot) {
      const row = box.querySelector('[data-rc-part="' + spot[0] + '"]');
      const again = row && (row.querySelector('[data-rc="' + spot[1] + '"]') || row.querySelector('button'));
      if (again) again.focus({ preventScroll: true });
    }
  }
  const redraw = () => { render(); if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh(); if (S.cam) S.cam.paint(); };

  /** Shots from an earlier visit that are still waiting on this phone. */
  async function waiting(id, openedAt) {
    const store = root.NBDPhotoQueueStore, from = ms(checkOf(id).since);
    if (!store || typeof store.all !== 'function') return;
    const uid = root._user && root._user.uid;
    const rows = (await store.all().catch(() => [])).filter((r) => r && r.leadId === id && (!r.uid || r.uid === uid) && !(r.capture && r.capture.edit) && ms(r.timestamp) <= openedAt && ms(r.timestamp) >= from);
    if (S.lead !== id || !rows.length) return;
    const up = cached(id), held = tally(rows);
    PARTS.forEach((p) => { S.base[p.id] = up[p.id] + held[p.id]; });
    redraw();
  }

  async function open(id) {
    if (!on() || !leadOf(id)) return;
    let bg = doc.getElementById('roofCheckModal');
    if (!bg) {
      bg = doc.createElement('div'); bg.className = 'modal-bg'; bg.id = 'roofCheckModal';
      bg.innerHTML = '<div class="modal rc-modal" role="dialog" aria-modal="true" aria-labelledby="rcTitle"><button type="button" class="modal-close" data-rc="close" aria-label="Close">✕</button>'
        + '<h2 class="rc-title" id="rcTitle">Roof check photos</h2><div class="rc-for"></div><div class="rc-body" aria-live="polite"></div></div>';
      doc.body.appendChild(bg);
    }
    S.lead = id; S.base = {}; S.shots = {}; S.failed = false;
    render();
    if (root.nbdModal) root.nbdModal.open(bg, { onClose: () => { if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh(); } }); else bg.classList.add('open');
    const now = Date.now();
    if (!loaded(id)) { await root.NBDPhotoCache.ensure([id]); if (S.lead !== id) return; S.failed = !loaded(id); redraw(); }
    // What is up now is the floor, so a shot that finishes uploading is not counted twice.
    S.base = cached(id);
    await waiting(id, now);
  }
  function close() {
    const bg = doc.getElementById('roofCheckModal');
    if (root.nbdModal) root.nbdModal.close(bg); else if (bg) bg.classList.remove('open');
  }

  async function save(id, patch, said) {
    const l = leadOf(id);
    if (!l) return false;
    // Shown at once. With no signal the write waits on the phone, so a second tap must not wait for the first.
    const before = l.roofCheckList, mine = l.roofCheckList = Object.assign({ skip: {} }, before, patch, { at: new Date().toISOString(), by: (root._user && root._user.uid) || null });
    redraw();
    try {
      await root.updateDoc(root.doc(root.db, 'leads', id), { roofCheckList: mine });
      if (said) toast(said, 'success');
      return true;
    } catch (e) {
      if (l.roofCheckList === mine) { if (before) l.roofCheckList = before; else delete l.roofCheckList; }
      redraw();
      toast('Not saved: ' + ((e && e.message) || 'try again'), 'error');
      return false;
    }
  }
  const mark = (id, part, off) => { const skip = Object.assign({}, checkOf(id).skip); if (off) skip[part] = true; else delete skip[part]; return save(id, { skip }); };

  // ═══ the camera ══════════════════════════════════════════════════════
  const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);
  async function shoot(id, first) {
    let at = first, el = null, press = null;
    const guide = {
      part() { const p = partOf(at); return { id: p.id, tags: [p.id], location: p.label }; },
      mount(modal) {
        el = doc.createElement('div'); el.className = 'rc-cam'; el.setAttribute('aria-live', 'polite');
        modal.querySelector('.pe-cam-viewfinder').appendChild(el);
        press = (ev) => {
          const t = ev.target.closest('[data-rc-cam]');
          if (!t) return;
          const go = t.getAttribute('data-rc-cam');
          if (go === 'skip') { const was = at; at = nextOf(view(id), at) || at; mark(id, was, true); guide.paint(); }
          else if (go === 'next') { at = nextOf(view(id), at) || at; guide.paint(); }
          else modal.querySelector('#cam-back-btn').click();
        };
        el.addEventListener('click', press);
        guide.paint();
      },
      paint() {
        if (!el || !el.isConnected) return;
        const v = view(id), r = v.rows.find((x) => x.id === at), next = nextOf(v, at);
        el.innerHTML = '<div class="rc-cam-t"><b>' + esc(r.label) + '</b><span>' + (r.done ? '✓ ' : '') + (r.count ? esc(statusOf(r)) : 'No photo yet') + '</span></div><div class="rc-cam-tip">' + esc(r.tip) + '</div><div class="rc-cam-b">'
          + (!r.count && r.no && next ? '<button type="button" data-rc-cam="skip">' + esc(r.no) + '</button>' : '')
          + (next ? '<button type="button" class="on" data-rc-cam="next">Next: ' + esc(partOf(next).label) + ' ›</button>' : '<button type="button" class="on" data-rc-cam="end">' + (v.missing.length ? 'Back to the list' : 'All done. Back to the list') + '</button>') + '</div>';
      },
      shot(p, n) { if (S.lead === id) { S.shots[p.id] = Math.max(0, (S.shots[p.id] || 0) + (n === undefined ? 1 : n)); redraw(); } },
      done() { S.cam = null; redraw(); },
    };
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos').catch(() => null);
    if (!engine()) { toast('The camera is still loading. Try again in a moment.', 'warning'); return; }
    S.cam = guide;
    engine().openCamera(id, guide);
  }

  async function startNew(id) {
    const q = 'Start a new roof check? Every photo stays on the job. Photos taken before now stop counting on this list.';
    const ask = root.nbdConfirm || ((m) => Promise.resolve(root.confirm(m)));
    if (!(await ask(q))) return;
    S.base = {}; S.shots = {};
    save(id, { since: new Date().toISOString() }, 'New roof check started');
  }

  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-rc]');
    if (!t) return;
    const what = t.getAttribute('data-rc'), row = t.closest('[data-rc-part]'), part = row && row.getAttribute('data-rc-part');
    if (what === 'open') open(t.getAttribute('data-rc-lead'));
    else if (what === 'close') close();
    else if (!S.lead) return;
    else if (what === 'shoot') shoot(S.lead, part);
    else if (what === 'next') { const v = view(S.lead); if (v.missing.length) shoot(S.lead, v.missing[0].id); }
    else if (what === 'skip') mark(S.lead, part, true);
    else if (what === 'back') mark(S.lead, part, false);
    else if (what === 'new') startNew(S.lead);
  });
  root.addEventListener('nbd:photos-loaded', render);

  root.NBDRoofCheck = Object.assign({ card, open, shoot, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/roof-check-photos.css?v=1');
  if (root.CustomerPhotoHub) root.CustomerPhotoHub.refresh();
})(typeof window !== 'undefined' ? window : null);
