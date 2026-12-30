/**
 * photo-fast.js: taking and sorting job photos faster on a phone (flag fasterPhotos, off unless it is switched
 * on, per login; 2026-12-29).
 *
 *   1. Picks that stay. Where on the house and what damage, as two rows of pills over the shutter. A pick is
 *      saved on every shot until it is changed or cleared, and is already picked when the Review & Tag sheet
 *      opens. The words, tags and location text are the ones that sheet has always saved (photo-engine.js
 *      QUICK_LOCATIONS / QUICK_DAMAGE); the damage also goes in /photos.damageType, the field Photo Review and
 *      the reports read. Picks belong to one job: another job starts with none.
 *   2. A GPS pill: good, weak or off. It says what the camera's one reading is worth. It changes nothing.
 *   3. The camera opened with no job: the customers within NEAR_JOB_M are listed, nearest first, and the camera
 *      opens on the one that is tapped. Never picked for the person. Today those shots cannot be saved at all.
 *   4. Several photos picked from the phone: each shows how far from the job it was taken. The ones at the job
 *      come first, ticked. Far away or no location: marked and left unticked. The person decides, and is told
 *      how many were left out.
 *
 * The photo's location is read on the phone to sort the list and goes nowhere: choose() hands back the same
 * files, in order. How a photo is held, sent and retried is photo-engine.js and photo-queue-store.js, untouched.
 *
 * Loaded by dark-features.js on the dashboard and by the photo picker on the customer page, only with the flag
 * on. The top half is pure and require()-able: tests/photo-fast-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'fasterPhotos';
  const NEAR_JOB_M = 150;    // about 500 ft: the house and a few next to it, so neighbours are both listed
  const AT_JOB_M = 200;      // about 650 ft: a phone photo's own location is looser than a live reading
  const GPS_GOOD_M = 25;
  const MAX_JOBS = 5;
  const FT = 3.28084;

  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const tagOf = (label) => str(label).toLowerCase().replace(/[ -]/g, '_');
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  /** What the camera's reading is worth. */
  function gpsState(geo) {
    if (!geo) return 'off';
    const a = geo.accuracy;
    return typeof a === 'number' && isFinite(a) && a <= GPS_GOOD_M ? 'good' : 'weak';
  }
  /** Metres in the words a roofer uses. */
  function far(m) {
    const ft = m * FT;
    if (ft < 1000) return Math.max(10, Math.round(ft / 10) * 10) + ' ft';
    const mi = ft / 5280;
    return (mi < 10 ? Math.max(0.2, Math.round(mi * 10) / 10) : Math.round(mi).toLocaleString('en-US')) + ' mi';
  }

  /** The customers near this reading, nearest first. geo: photo-engine.js _capture (the one distance formula). */
  function nearJobs(leads, here, geo) {
    const at = here && geo.finiteLatLng(here.lat, here.lng);
    if (!at || !(here.accuracy == null || here.accuracy <= geo.GEO_MAX_ACCURACY_M)) return [];
    return (Array.isArray(leads) ? leads : []).reduce((all, l) => {
      const p = l && l.id && !l.deleted && !l.isProspect && geo.finiteLatLng(l.lat, l.lng);
      const m = p ? geo.haversineMeters(at, p) : Infinity;
      return m <= NEAR_JOB_M ? all.concat({ lead: l, m }) : all;
    }, []).sort((a, b) => a.m - b.m).slice(0, MAX_JOBS);
  }

  /** Picked photos in the order to show them. places[i] is where files[i] was taken, or null. */
  function sortPhotos(files, places, job, geo) {
    const rows = files.map((file, i) => {
      const p = places[i] && geo.finiteLatLng(places[i].lat, places[i].lng);
      const m = p ? geo.haversineMeters(job, p) : null;
      return { file, i, m, kind: m === null ? 'none' : m <= AT_JOB_M ? 'near' : 'far' };
    });
    const rank = { near: 0, far: 1, none: 2 };
    // Within a group the phone's own order is kept, except far away: nearest first.
    rows.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.kind === 'far' ? a.m - b.m : 0) || a.i - b.i);
    rows.forEach((r) => { r.on = r.kind === 'near'; });
    return rows;
  }
  const saysOf = (r) => (r.kind === 'none' ? 'No location on this photo' : r.kind === 'near' ? 'At the job, ' + far(r.m) : far(r.m) + ' from the job');

  /** /photos.damageType for these tags, or ''. Only a damage the shared list knows; anything else stays a tag. */
  function damageOf(tags, labels, canon) {
    if (!canon) return '';
    const known = canon.options().map((o) => o[0]);
    const mine = (labels || []).map(tagOf).filter((t) => (tags || []).indexOf(t) !== -1);
    return mine.map((t) => (t === 'lifted' ? 'lifted_shingle' : canon.normalize(t))).find((t) => known.indexOf(t) !== -1) || '';
  }

  const api = { FLAG, NEAR_JOB_M, AT_JOB_M, GPS_GOOD_M, tagOf, gpsState, far, nearJobs, sortPhotos, saysOf, damageOf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDPhotoFast) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const doc = root.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && root.NBDFlags.enabled(FLAG)) && (root._userClaims || {}).role !== 'viewer';
  const engine = () => (root.PhotoEngine && !root.PhotoEngine.__nbdLazyPhotosStub ? root.PhotoEngine : null);
  const nameOf = (l) => [str(l.firstName), str(l.lastName)].filter(Boolean).join(' ') || str(l.name) || str(l.address).split(',')[0] || 'Customer with no name';

  /** A dialog of this file's own. However it is closed, it leaves the page and onClose hears of it once. */
  function dialog(id, title, onClose) {
    const old = doc.getElementById(id);
    if (old) { if (root.nbdModal) root.nbdModal.close(old); old.remove(); }
    const bg = doc.createElement('div');
    bg.className = 'modal-bg pf-bg'; bg.id = id;
    bg.innerHTML = '<div class="modal pf-modal" role="dialog" aria-modal="true" aria-labelledby="' + id + 'T"><h2 class="pf-title" id="' + id + 'T">' + esc(title) + '</h2><div class="pf-body"></div></div>';
    doc.body.appendChild(bg);
    const gone = () => { bg.remove(); onClose(); };
    if (root.nbdModal) root.nbdModal.open(bg, { static: true, onClose: gone }); else bg.classList.add('open');
    return { bg, body: bg.querySelector('.pf-body'), close() { if (root.nbdModal) root.nbdModal.close(bg); else gone(); } };
  }

  // ── 1 and 2: over the live camera ────────────────────────────────────
  const P = { lead: '', where: [], damage: [] };
  const KINDS = [['where', 'Where on the house', 'Where'], ['damage', 'Damage', 'Damage']];
  const GPS = { wait: ['Finding GPS', 'Looking for your location'], good: ['GPS good', 'Location is good'], weak: ['GPS weak', 'Location is weak, so it can be off by a house or more'], off: ['GPS off', 'No location. Photos are saved without one'] };
  const forLead = (id) => { if (P.lead !== id) { P.lead = id; P.where = []; P.damage = []; } };

  function rowHtml(kind, name, short, labels) {
    const mine = P[kind];
    // What is picked sits at the left edge, outside the part that scrolls, so it is never out of sight.
    return '<div class="pf-row" role="group" aria-label="' + esc(name) + '">'
      + (mine.length ? '<button type="button" class="pf-pill is-on" data-pf-clear="' + kind + '" aria-label="' + esc(name + ': ' + mine.join(', ') + '. Clear') + '">' + esc(mine.join(', ')) + ' <span aria-hidden="true">✕</span></button>' : '<span class="pf-name">' + esc(short) + '</span>')
      + '<div class="pf-scroll" data-pf-scroll="' + kind + '">' + labels.filter((l) => mine.indexOf(l) === -1).map((l) => '<button type="button" class="pf-pill" data-pf-pick="' + kind + '" data-pf-label="' + esc(l) + '">' + esc(l) + '</button>').join('') + '</div></div>';
  }
  /**
   * Draw over the camera. cx: { leadId, geo: promise of the reading, where, damage: the sheet's own words,
   * guided: a guided shoot names each shot itself, so it gets the GPS pill alone }.
   */
  function mount(modal, cx) {
    forLead(cx.leadId);
    const el = doc.createElement('div');
    el.className = 'pf-hud';
    el.innerHTML = '<div class="pf-gps" role="status" data-gps="wait"></div><div class="pf-rows"></div>';
    modal.querySelector('.pe-cam-viewfinder').appendChild(el);
    const gps = el.querySelector('.pf-gps'), rows = el.querySelector('.pf-rows');
    const say = (s) => { gps.setAttribute('data-gps', s); gps.textContent = GPS[s][0]; gps.title = GPS[s][1]; };
    say('wait');
    Promise.resolve(cx.geo).then((g) => say(gpsState(g)), () => say('off'));
    if (cx.guided) return;
    modal.classList.add('pf-on');
    const paint = (back) => {
      const was = {};
      rows.querySelectorAll('[data-pf-scroll]').forEach((s) => { was[s.getAttribute('data-pf-scroll')] = s.scrollLeft; });
      rows.innerHTML = KINDS.map((k) => rowHtml(k[0], k[1], k[2], cx[k[0]])).join('');
      rows.querySelectorAll('[data-pf-scroll]').forEach((s) => { s.scrollLeft = was[s.getAttribute('data-pf-scroll')] || 0; });
      const f = back && (rows.querySelector('[data-pf-clear="' + back + '"]') || rows.querySelector('[data-pf-pick="' + back + '"]'));
      if (f) f.focus({ preventScroll: true });
    };
    rows.addEventListener('click', (ev) => {
      const t = ev.target.closest('button');
      if (!t) return;
      const kind = t.getAttribute('data-pf-pick') || t.getAttribute('data-pf-clear');
      P[kind] = t.hasAttribute('data-pf-pick') ? [t.getAttribute('data-pf-label')] : [];
      paint(kind);
    });
    paint();
  }
  /** What the next shot is saved with, as photo-engine.js takes it, or null with nothing picked. */
  const part = () => (P.where.length || P.damage.length ? { tags: P.where.concat(P.damage).map(tagOf), location: P.where.join(', ') } : null);
  /** The Review & Tag sheet: starts with the picks, and what is saved there is what stays picked. */
  function sheet(modal, leadId) {
    forLead(leadId);
    const pills = (box) => Array.from(modal.querySelectorAll('#' + box + ' .pe-tag-pill'));
    const boxes = { where: 'location-pills', damage: 'damage-pills' };
    Object.keys(boxes).forEach((k) => pills(boxes[k]).forEach((b) => b.classList.toggle('selected', P[k].indexOf(b.textContent.trim()) !== -1)));
    modal.querySelector('#save-next-btn').addEventListener('click', () => {
      Object.keys(boxes).forEach((k) => { P[k] = pills(boxes[k]).filter((b) => b.classList.contains('selected')).map((b) => b.textContent.trim()); });
    });
  }

  // ── 3: which job ─────────────────────────────────────────────────────
  /** Ask which job the camera is for. Resolves to a lead id, or '' when none is picked. */
  function pickJob(geoPromise) {
    return new Promise((resolve) => {
      const d = dialog('pfJob', 'Which job are these photos for?', () => resolve(''));
      const end = (id) => { resolve(id); d.close(); };
      const foot = '<div class="pf-foot"><button type="button" class="btn btn-ghost" data-pf-job="">Not now</button></div>';
      d.body.innerHTML = '<p class="pf-note" role="status">Looking for customers near you…</p>' + foot;
      d.body.addEventListener('click', (ev) => {
        const t = ev.target.closest('[data-pf-job],[data-pf-new]');
        if (!t) return;
        end(t.getAttribute('data-pf-job') || '');
        if (t.hasAttribute('data-pf-new')) root.openLeadModal();
      });
      Promise.resolve(geoPromise).catch(() => null).then((here) => {
        if (!d.bg.isConnected) return;
        const near = nearJobs(root._leads, here, engine()._capture);
        const none = !here ? 'Your location is off or not found, so customers near you cannot be listed.'
          : here.accuracy > engine()._capture.GEO_MAX_ACCURACY_M ? 'Your location is too weak right now to tell which house you are at.'
            : 'No customer within ' + Math.round(NEAR_JOB_M * FT / 100) * 100 + ' ft of you.';
        d.body.innerHTML = near.length
          ? '<p class="pf-note" role="status">' + (near.length === 1 ? 'This customer is near you. Tap to open the camera on that job.' : 'These customers are near you. Tap the right one to open the camera on that job.') + '</p><div class="pf-jobs">'
            + near.map((n) => '<button type="button" class="pf-job" data-pf-job="' + esc(n.lead.id) + '"><b>' + esc(nameOf(n.lead)) + '</b><span>' + esc(str(n.lead.address) || 'No address') + '</span><em>About ' + far(n.m) + ' away</em></button>').join('') + '</div>' + foot
          : '<p class="pf-note" role="status">' + none + ' Open the customer first, then tap the camera.</p>'
            + (typeof root.openLeadModal === 'function' ? foot.replace('</div>', '<button type="button" class="btn btn-orange" data-pf-new>New customer</button></div>') : foot);
        const first = d.body.querySelector('button');
        if (first) first.focus({ preventScroll: true });
      });
    });
  }

  // ── 4: photos picked from the phone ──────────────────────────────────
  async function placesOf(files, tick) {
    const exif = await import('/pro/js/photo-exif.js?v=1');
    const out = new Array(files.length).fill(null);
    let next = 0, done = 0;
    // A few at a time: a hundred iPhone photos opened together stall the page.
    const reader = async () => {
      while (next < files.length) {
        const i = next++;
        const f = await exif.photoExifFields(files[i], Date.now()).catch(() => null);
        out[i] = (f && f.geoLocation) || null;
        tick(++done);
      }
    };
    await Promise.all([reader(), reader(), reader(), reader()]);
    return out;
  }
  const HEADS = { near: 'Taken at the job', far: 'Taken somewhere else', none: 'No location on the photo' };

  /**
   * Which of these files to add to this job, in order. Hands back the files as they came when there is nothing
   * to sort by: one file, a job with no map point, or the reader did not load.
   */
  async function choose(files, lead) {
    if (!on() || !files || files.length < 2) return files;
    if (!engine() && root.ScriptLoader) await root.ScriptLoader.loadBundle('photos');
    const geo = engine() && engine()._capture, job = geo && lead && geo.finiteLatLng(lead.lat, lead.lng);
    if (!job) return files;
    const urls = [];
    return new Promise((resolve) => {
      let open = true;
      const d = dialog('pfPick', 'Which photos go on this job?', () => { open = false; urls.forEach((u) => URL.revokeObjectURL(u)); resolve([]); });
      const end = (list) => { if (open) { resolve(list); d.close(); } };
      d.body.innerHTML = '<p class="pf-note" role="status">Checking where ' + files.length + ' photos were taken…</p><div class="pf-foot"><button type="button" class="btn btn-ghost" data-pf-go="cancel">Cancel</button></div>';
      let rows = [];
      const paintFoot = () => {
        const n = rows.filter((r) => r.on).length, out = rows.length - n, go = d.body.querySelector('[data-pf-go="add"]');
        go.disabled = !n;
        go.textContent = n ? 'Add ' + plural(n, 'photo') : 'Nothing ticked';
        d.body.querySelector('.pf-left').textContent = out ? plural(out, 'photo') + ' not ticked, so not added.' : 'All ' + rows.length + ' are ticked.';
        d.body.querySelectorAll('[data-pf-all]').forEach((b) => { b.textContent = rows.every((r) => r.kind !== b.getAttribute('data-pf-all') || r.on) ? 'Untick all' : 'Tick all'; });
      };
      d.body.addEventListener('change', (ev) => {
        const r = rows[ev.target.getAttribute('data-pf-row')];
        if (r) { r.on = ev.target.checked; paintFoot(); }
      });
      d.body.addEventListener('click', (ev) => {
        const t = ev.target.closest('[data-pf-go],[data-pf-all]');
        if (!t) return;
        const kind = t.getAttribute('data-pf-all');
        if (kind) {
          const all = rows.every((r) => r.kind !== kind || r.on);
          rows.forEach((r, i) => { if (r.kind === kind) { r.on = !all; d.body.querySelector('[data-pf-row="' + i + '"]').checked = r.on; } });
          paintFoot();
        } else if (t.getAttribute('data-pf-go') === 'cancel') { end([]); toast('No photos were added', 'info'); }
        else {
          const picked = rows.filter((r) => r.on), out = rows.length - picked.length;
          end(picked.map((r) => r.file));
          if (out) toast(plural(out, 'photo') + ' left out. They are still on your phone.', 'info');
        }
      });
      placesOf(files, (n) => { const p = open && d.body.querySelector('.pf-note'); if (p && n % 5 === 0) p.textContent = 'Checking where the photos were taken… ' + n + ' of ' + files.length; })
        .then((places) => {
          if (!open) return;
          rows = sortPhotos(files, places, job, geo);
          const bare = rows.every((r) => r.kind === 'none');
          d.body.innerHTML = '<p class="pf-note" role="status">' + (bare ? 'None of these photos has a location. Some phones leave it out. Tick the ones that belong here.' : 'Photos taken at the job are ticked. Tick any others that belong here.') + '</p>'
            + ['near', 'far', 'none'].map((k) => {
              const mine = rows.filter((r) => r.kind === k);
              return !mine.length ? '' : '<section class="pf-group is-' + k + '"><div class="pf-h"><h3>' + HEADS[k] + ' (' + mine.length + ')</h3><button type="button" class="btn btn-ghost" data-pf-all="' + k + '" aria-label="Tick or untick all: ' + HEADS[k] + '"></button></div><div class="pf-photos">'
                + mine.map((r) => {
                  const u = URL.createObjectURL(r.file); urls.push(u);
                  return '<label class="pf-photo"><input type="checkbox" data-pf-row="' + rows.indexOf(r) + '"' + (r.on ? ' checked' : '') + '><img src="' + u + '" alt="" loading="lazy" decoding="async"><span>' + esc(saysOf(r)) + '</span></label>';
                }).join('') + '</div></section>';
            }).join('')
            + '<div class="pf-foot is-stuck"><span class="pf-left" aria-live="polite"></span><button type="button" class="btn btn-ghost" data-pf-go="cancel">Cancel</button><button type="button" class="btn btn-orange" data-pf-go="add"></button></div>';
          paintFoot();
        }, () => end(files));   // the reader did not load: as if the switch were off
    });
  }

  root.NBDPhotoFast = Object.assign({}, api, { on, mount, part, sheet, pickJob, choose, damageOf: (tags, labels) => damageOf(tags, labels, root.NBD_PHOTO_DAMAGE), _p: P });
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/photo-fast.css?v=1');
})(typeof window !== 'undefined' ? window : null);
